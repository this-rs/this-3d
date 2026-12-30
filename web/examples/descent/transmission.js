import {Vector4,DataTexture,RGFormat,LinearFilter,LinearMipmapLinearFilter,WebGLRenderTarget,HalfFloatType,NoBlending} from 'three';
import {swimmerPathGLSL} from './swimmer-light.js';

// Both canopy masks have the same size, sampling and mip convention.
// Keep the two charts in separate channels to free one WebGL2 sampler
// on the littoral path without shrinking the terrain texture budget.
export function packCanopies(forest,trees){
  const {width,height,data}=forest.image,far=trees.image;
  if(width!==far.width||height!==far.height)throw Error('Mismatched canopy charts');
  const bytes=new Uint8Array(2*width*height);
  for(let i=0;i<data.length;i++){bytes[2*i]=data[i];bytes[2*i+1]=far.data[i];}
  const map=new DataTexture(bytes,width,height,RGFormat);
  map.generateMipmaps=true;
  map.magFilter=LinearFilter;
  map.minFilter=LinearMipmapLinearFilter;
  map.needsUpdate=true;
  return map;
}

// Conservative bounds for a pass containing just the submerged body.
// Each anatomical probe covers its adjacent cross-section. Include both
// the true position and its projection up to the mean plane, so that
// the flat refraction of every submerged point remains inside the box.
export function swimmerRect(camera,points,w,h,out,datum=0){
  camera.updateMatrixWorld();
  const m=camera.matrixWorldInverse.elements,f=camera.projectionMatrix.elements;
  let left=w,right=0,low=h,high=0;
  for(const {x,y,z} of points){
    const r=.245;
    const u=m[0]*x+m[8]*z+m[12],v=m[1]*x+m[9]*z+m[13],d=-m[2]*x-m[10]*z-m[14];
    for(let i=0;i<2;i++){
      const level=i?y:datum,depth=d-m[6]*level;
      if(depth<r+camera.near)return out.set(0,0,w,h);
      const a=u+m[4]*level,b=v+m[5]*level;
      // Extrema over a camera-space cube enclosing the sphere.
      left=Math.min(left,w*.5*(1+f[0]*(a-r)/(depth+(a<r?-r:r))));
      low=Math.min(low,h*.5*(1+f[5]*(b-r)/(depth+(b<r?-r:r))));
      right=Math.max(right,w*.5*(1+f[0]*(a+r)/(depth+(a>-r?-r:r))));
      high=Math.max(high,h*.5*(1+f[5]*(b+r)/(depth+(b>-r?-r:r))));
    }
  }
  left=Math.max(0,Math.floor(left)-2);
  low=Math.max(0,Math.floor(low)-2);
  return out.set(left,low,Math.max(0,Math.min(w,Math.ceil(right)+2)-left),
    Math.max(0,Math.min(h,Math.ceil(high)+2)-low));
}

// One linear layer of submerged radiance and vertical distances. It
// contains only the swimmer. Draw it from the real camera with a flat
// interface, then account for the full, time-varying interface per ray.
// The terrain and sky need no additional render. Mobile without floating
// point targets retains the per-vertex path.
export function createTransmission(){
  let target;
  const layer={value:null},enabled={value:false},bounds={value:new Vector4()};
  function begin(){
    enabled.value=false;
  }
  function capture(renderer,camera,mesh,points,width,height,cull,datum=0){
    if(!target)target=new WebGLRenderTarget(width,height,{type:HalfFloatType});
    target.setSize(width,height);
    const rect=target.scissor;
    if(cull)swimmerRect(camera,points,width,height,rect,datum);
    else rect.set(0,0,width,height);
    target.scissorTest=cull;
    // Never filter across a scissor edge into a previous frame.
    bounds.value.set((rect.x+.5)/width,(rect.y+.5)/height,
      (rect.x+rect.z-.5)/width,(rect.y+rect.w-.5)/height);
    const {material}=mesh,mode=material.uniforms.waterPass;
    const blending=material.blending,alpha=renderer.getClearAlpha(),prior=renderer.getRenderTarget();
    mode.value=1;
    material.blending=NoBlending;
    try{
      renderer.setRenderTarget(target);
      renderer.setClearAlpha(0);
      renderer.render(mesh,camera);
    }finally{
      renderer.setRenderTarget(prior);
      renderer.setClearAlpha(alpha);
      material.blending=blending;
      mode.value=2;
    }
    layer.value=target.texture;
    enabled.value=true;
  }
  return {uniforms:{swimmerLayer:layer,traceSwimmer:enabled,swimmerBounds:bounds},begin,capture,dispose(){target?.dispose();}};
}

export const transmissionGLSL=/* glsl */`
${swimmerPathGLSL}
uniform sampler2D swimmerLayer;
uniform bool traceSwimmer;
uniform vec4 swimmerBounds;
bool onLayer(vec2 uv){
  return all(greaterThanEqual(uv,swimmerBounds.xy))&&all(lessThanEqual(uv,swimmerBounds.zw));
}
// The flat reference plane follows the local swell under the swimmer.
// Bias signed depth to distinguish crests from the empty background.
vec3 throughSwimmer(vec3 water,vec2 p,vec3 ray,vec3 normal,float facing,vec4 wake,vec3 waterLight,out float coverage){
  coverage=0.;
  vec2 referenceSlope=ray.xz*inversesqrt(.777+ray.y*ray.y);
  vec3 bent=refract(ray,normal,1./1.333);
  vec2 tangent=bent.xz/max(.36,-bent.y);
  vec2 delta=tangent-referenceSlope;
  vec3 v=mat3(viewMatrix)*ray;
  vec3 shift=mat3(viewMatrix)*vec3(delta.x,0.,delta.y);
  // When the exit moves vertically by eta the refracted column grows
  // by eta, relative to the reference interface.
  float eta=wake.z-oceanDatum;
  vec3 lift=mat3(viewMatrix)*vec3(tangent.x,-1.,tangent.y)*eta;
  float range=max(.3,distance(cameraPosition,vec3(p.x,wake.z,p.y)));
  vec2 uv=gl_FragCoord.xy/size;
  vec2 focal=.5*vec2(projectionMatrix[0][0],projectionMatrix[1][1]);
  vec2 raySlope=v.xy/max(.01,-v.z);
  float first=onLayer(uv)?textureLod(swimmerLayer,uv,0.).a:0.;
  float bias=oceanParams.x>0.?1.2:.25;
  float reference=first>.10?first-bias:.115;
  vec4 hit;
  for(int i=0;i<2;i++){
    vec3 diff=lift+shift*reference;
    float z=-v.z*(range+reference*inversesqrt(.777+ray.y*ray.y))-diff.z;
    vec2 sampleUV=uv+focal*(diff.xy+diff.z*raySlope)/max(.08,z);
    if(!onLayer(sampleUV))return water;
    hit=textureLod(swimmerLayer,sampleUV,0.);
    if(hit.a<.065)return water;
    reference=hit.a-bias;
  }
  float depth=max(0.,reference+eta);
  // The capture includes incident illumination only. Apply extinction
  // once along the final, refracted segment ending on this moving facet.
  float path=depth/max(.36,-bent.y);
  float bubbles=clamp(wake.a,0.,1.);
  vec3 transmitted;
  if(oceanParams.x>0.){
    // At sea the unobstructed ray already supplies the full scattering
    // integral. Retain the fraction in front of the swimmer. At depth
    // the silhouette must converge to the actual neighbouring water.
    vec3 tau=(suitExtinction+vec3(3.8*bubbles))*path;
    transmitted=hit.rgb*exp(-tau)+water*(1.-exp(-tau-suitDiffuse*depth));
  }else{
    // A lake pixel can include sediment reflected off the bed behind
    // the opaque body. Integrate the foreground column independently.
    transmitted=swimmerPath(hit.rgb,waterLight,depth,0.,path,bubbles);
  }
  coverage=smoothstep(.065,.15,hit.a);
  return mix(water,transmitted,coverage);
}
`;
