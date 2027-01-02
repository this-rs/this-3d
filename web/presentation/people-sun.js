import {
  DepthTexture,MathUtils,Matrix4,Mesh,MeshDepthMaterial,NearestFilter,OrthographicCamera,
  Scene,SkinnedMesh,UnsignedIntType,Vector3,WebGLRenderTarget,
} from 'three';
import {peopleHairShadowLayer} from './people-hair.js';

// The world map has 62.5 mm texels. A second, head-sized projection samples
// the first sunlit surface every 0.70 mm, including a moving hair silhouette.
// Centre it on the joint rather than a camera-relative portrait rectangle.
const size=512,half=.18,range=.64;
export function createFaceSun(root){
  const head=root.getObjectByName('Head');
  const uniforms={
    faceDepth:{value:null},faceProjection:{value:new Matrix4()},
    faceDirectionWorld:{value:new Vector3()},faceBlend:{value:0},sourceSlope:{value:0},
  };
  const scene=new Scene(),depth=new MeshDepthMaterial({colorWrite:false});
  const links=[];
  const camera=new OrthographicCamera(-half,half,half,-half,0,range);
  const centre=new Vector3(),sun=uniforms.faceDirectionWorld.value;
  let target;
  function collect(){
    root.traverse(source=>{
      if(!source.isMesh)return;
      // Large shadow maps still use the coarse ribbon proxy. The
      // local map gets a fixed subset of the actual follicle curves.
      if(source.layers.isEnabled(peopleHairShadowLayer))return;
      const hair=!!source.faceShadow;
      if(!hair&&!['face','head','eyes','mouth'].includes(source.material.name))return;
      // Share the geometry, skeleton, morph weights and drape uniforms.
      // Never reparent the walker, nor draw every individual hair.
      const Copy=source.isSkinnedMesh?SkinnedMesh:Mesh;
      const copy=hair?source.faceShadow({...uniforms,shadowRange:{value:range}}):
        new Copy(source.geometry,source.customDepthMaterial??depth);
      if(source.isSkinnedMesh)copy.bind(source.skeleton,source.bindMatrix);
      copy.morphTargetInfluences=source.morphTargetInfluences;
      copy.frustumCulled=copy.matrixAutoUpdate=false;
      scene.add(copy);
      links.push({source,copy,hair});
    });
  }
  function shade(renderer,view,height,direction,slope=0){
    uniforms.sourceSlope.value=Number.isFinite(slope)?MathUtils.clamp(slope,0,.24):0;
    uniforms.faceBlend.value=0;
    if(!head||!direction||direction.y<=0)return;
    centre.setFromMatrixPosition(head.matrixWorld);
    const distance=view.isOrthographicCamera?1:-centre.applyMatrix4(view.matrixWorldInverse).z;
    const pixels=.11*height*view.projectionMatrix.elements[5]/Math.max(distance,.001);
    if(distance<=0||pixels<=44)return;
    if(!target){
      collect();
      const map=new DepthTexture(size,size,UnsignedIntType);
      map.minFilter=map.magFilter=NearestFilter;
      target=new WebGLRenderTarget(size,size,{depthTexture:map});
      uniforms.faceDepth.value=map;
    }
    for(const {source,copy,hair} of links){
      copy.visible=hair||source.visible;
      copy.matrix.copy(source.matrixWorld);
    }
    sun.copy(direction).normalize();
    centre.set(.0,.012,.026).applyMatrix4(head.matrixWorld);
    camera.up.set(0,0,-1);
    camera.position.copy(centre).addScaledVector(sun,range/2);
    camera.lookAt(centre);
    camera.updateMatrixWorld();
    uniforms.faceProjection.value.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
    const prior=renderer.getRenderTarget();
    try{
      renderer.setRenderTarget(target);
      if(!renderer.autoClear||!renderer.autoClearDepth)renderer.clearDepth();
      renderer.render(scene,camera);
      uniforms.faceBlend.value=MathUtils.smoothstep(pixels,44,86);
    }finally{renderer.setRenderTarget(prior);}
  }
  return {uniforms,shade,dispose(){
    target?.dispose();depth.dispose();
    for(const {hair,copy} of links)if(hair){
      copy.geometry.dispose();
      copy.material.dispose();
    }
  }};
}

export const faceSunGLSL=/* glsl */`
uniform highp sampler2D faceDepth;
uniform mat4 faceProjection;
uniform vec3 faceDirectionWorld;
uniform float faceBlend,sourceSlope;
// For a broad emitter, find the blocker plane in the local head map.
// The source's angular radius and separation set the penumbra width.
// Keep the original close-contact kernel on a lid or a contacting lip.
vec3 emitterShadow(vec2 at,float z,vec2 slope,vec3 contact){
  vec2 stepDir=vec2(1.,0.);
  mat2 rotate=mat2(-.73737,.67549,-.67549,-.73737);
  float separation=0.,blockers=0.;
  float sweep=sourceSlope*42.*${size/(half*2000)};
  for(int j=0;j<12;j++){
    vec2 d=stepDir*sweep*sqrt((float(j)+.5)/12.);
    ivec2 ij=ivec2(at+d);
    vec2 offset=vec2(ij)+.5-at;
    float depth=(z-texelFetch(faceDepth,ij,0).r)*${range*1000}.;
    float gap=depth+dot(slope,offset);
    float hit=smoothstep(3.,7.,gap)*smoothstep(1.,6.,depth);
    blockers+=hit;
    separation+=hit*min(gap,68.);
    stepDir=rotate*stepDir;
  }
  float radius=sourceSlope*separation/max(blockers,.01)*${size/(half*2000)};
  if(radius<1.6)return contact;
  float visible=0.,sum=0.;
  for(int j=0;j<40;j++){
    float r2=(float(j)+.5)/40.;
    vec2 p=at+stepDir*radius*sqrt(r2);
    ivec2 ij=ivec2(p);
    vec2 d=vec2(ij)+.5-at;
    float gap=(z-texelFetch(faceDepth,ij,0).r)*${range*1000}.+dot(d,slope);
    float w=1.-r2;
    visible+=w*(1.-smoothstep(.38,1.3+.045*length(d),gap));
    sum+=w;
    stepDir=rotate*stepDir;
  }
  return mix(contact,vec3(visible/sum),smoothstep(1.6,4.,radius)*smoothstep(.1,2.,blockers));
}
// RGB is visibility at three diffusion radii. W is the separation (mm)
// from the first surface along the actual sun ray, before receiver bias.
vec4 faceSun(vec3 n,vec3 l){
  vec3 worldLight=l*mat3(viewMatrix);
  if(faceBlend<=0.||dot(worldLight,faceDirectionWorld)<.99999)return vec4(1.,1.,1.,0.);
  vec3 p=cameraPosition-(vec4(vViewPosition,0.)*viewMatrix).xyz;
  vec3 clip=(faceProjection*vec4(p,1.)).xyz;
  float weight=faceBlend*(1.-smoothstep(.85,.98,max(max(abs(clip.x),abs(clip.y)),abs(clip.z))));
  if(weight<=0.)return vec4(1.,1.,1.,0.);
  vec3 q=clip*.5+.5;
  vec2 at=q.xy*${size}.;
  // Receiver-plane correction keeps a sloped cheek from shadowing itself.
  vec2 slope=(mat3(faceProjection)*(n*mat3(viewMatrix))).xy*${half*1000*2/size*half}/max(.16,dot(l,n));
  vec3 lit=vec3(0.),total=vec3(0.);
  float gap=0.;
  // The footprint moves continuously across texels. Compact support at
  // 2.5 texels avoids taps popping in/out on the brow and side of the nose.
  for(int j=-2;j<=2;j++)for(int i=-2;i<=2;i++){
    ivec2 ij=ivec2(at)+ivec2(i,j);
    vec2 d=vec2(ij)+.5-at;
    float mm=(q.z-texelFetch(faceDepth,ij,0).r)*${range*1000}.;

    float delta=mm+dot(d,slope);
    float beam=1.-smoothstep(.20,.74,delta);
    float r2=dot(d,d);
    vec3 kernel=max(vec3(0.),exp(-r2*vec3(.11,.34,.69))-vec3(.50283,.11943,.01340));
    gap+=kernel.r*clamp(mm,0.,20.);
    lit+=beam*kernel;
    total+=kernel;
  }
  vec3 beam=lit/total;
  if(sourceSlope>0.&&all(lessThan(abs(clip.xy),vec2(.90))))
    beam=emitterShadow(at,q.z,slope,beam);
  return vec4(mix(vec3(1.),beam,weight),gap/total.r*weight);
}
`;

// The street map and the local sampler otherwise shadow the same surface
// twice. On the 38 m / 2048 street map, even the nose or the edge of a
// hair card can occlude a whole 19 mm cell. Advance ONLY that receiver
// along the sun ray by up to four world texels. Local depth still tests
// the true surface with submillimetre bias, including eyes and strands.
// Retain the regular depth for other lights, outside the local frustum,
// and for small characters without a local pass.
export function separateFaceSun(vertex){
  return `uniform vec3 faceDirectionWorld;
uniform mat4 faceProjection;
uniform float faceBlend;
`+vertex.replace('#include <shadowmap_vertex>',`$&
#if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
  if(faceBlend>0.){
    vec3 localClip=(faceProjection*worldPosition).xyz;
    float limit=max(max(abs(localClip.x),abs(localClip.y)),abs(localClip.z));
    float localWeight=faceBlend*(1.-smoothstep(.85,.98,limit));
    mat4 lightMap=directionalShadowMatrix[0];
    vec4 along=lightMap*vec4(faceDirectionWorld,0.);
    float scale=length(vec3(lightMap[0].x,lightMap[1].x,lightMap[2].x));
    float cell=1./max(1.,scale*directionalLightShadows[0].shadowMapSize.x);
    if(length(along.xy)<.001*scale)
      vDirectionalShadowCoord[0]+=along*localWeight*min(.078,4.*cell);
  }
#endif`);
}
