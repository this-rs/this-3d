import {
  DataTexture,DoubleSide,InstancedBufferAttribute,InstancedBufferGeometry,
  Matrix4,Mesh,MeshDepthMaterial,RGBAIntegerFormat,ShaderMaterial,UniformsLib,UniformsUtils,
  UnsignedShortType,Vector3,
} from 'three';

// Only a directional shadow camera should enable this additional layer.
export const peopleHairShadowLayer=30;
const drapeGLSL=/* glsl */`
uniform vec3 skull;
uniform mat4 shoulders,leftArm,rightArm;
vec3 drapeHair(vec3 p){
  // The root rides the Head bone. Ends resting on the jacket follow the
  // upper spine instead of swinging through a moving shoulder.
  float depth=skull.y-p.y;
  float drape=smoothstep(.044,.157,depth);
  float outer=smoothstep(.084,.15,abs(p.x-skull.x));
  // Leave room for the strap and deltoid. The tips on the outer edge
  // follow the upper arm as it swings past the chest.
  float front=smoothstep(-.018,.016,p.z-skull.z);
  p.z+=smoothstep(.085,.213,depth)*mix(-.004,.012+.013*outer,front);
  vec4 q=vec4(p,1.);
  vec3 arm=((p.x>skull.x?leftArm:rightArm)*q).xyz;
  vec3 rest=mix((shoulders*q).xyz,arm,outer*smoothstep(.115,.21,depth));
  return mix(p,rest,drape);
}`;

// Lead stores one curve per lock in a normalized u16 accessor. Keep the
// original precision, and share a single strip of 2 * nodes vertices. The
// order of the curves in the GLB is already a fair sample at every LOD.
const vertexShader=/* glsl */`
uniform highp usampler2D curves;
${drapeGLSL}
uniform vec3 corner;
uniform float span,widthScale;
uniform int nodes;
attribute vec4 dye;
varying vec3 strand,viewRay,outward,colour;
varying float exposure;
vec4 sampleCurve(int k){
  int i=gl_InstanceID*nodes+clamp(k,0,nodes-1);
  vec4 q=vec4(texelFetch(curves,ivec2(i%1024,i/1024),0))/65535.;
  vec3 p=drapeHair(corner+span*q.xyz);
  return vec4(p,q.w);
}
void main(){
  int k=gl_VertexID/2;
  float t=float(k)/float(nodes-1);
  vec4 p=sampleCurve(k);
  vec3 d=sampleCurve(k+1).xyz-sampleCurve(k-1).xyz;
  vec3 tangent=d*inversesqrt(max(dot(d,d),1.e-14));
  vec3 v=(modelViewMatrix*vec4(p.xyz,1.)).xyz;
  vec3 line=mat3(modelViewMatrix)*tangent;
  vec3 side=cross(line,v);
  side*=inversesqrt(max(dot(side,side),1.e-14));
  float signSide=(gl_VertexID%2==0)?-1.:1.;
  float taper=1.-.67*smoothstep(.78,1.,t);
  float radius=.00015*dye.a*widthScale*taper*length(modelViewMatrix[0].xyz);
  gl_Position=projectionMatrix*vec4(v+side*radius*signSide,1.);
  strand=line;
  viewRay=-v;
  outward=normalMatrix*(p.xyz-skull);
  exposure=p.w;
  colour=dye.rgb*dye.rgb;
}`;

const fragmentShader=/* glsl */`
#include <common>
#include <lights_pars_begin>
varying vec3 strand,viewRay,outward,colour;
varying float exposure;
vec3 fibreLight(vec3 t,vec3 v,vec3 n,vec3 l){
  float sl=clamp(dot(t,l),-1.,1.);
  float sum=sl+dot(t,v);
  float tilt=.07+.085*(fract(colour.x*4177.)-.5);
  float diffuse=sqrt(max(0.,1.-sl*sl))*(.45+.55*dot(n,l));
  float primary=exp(-32.*(sum+2.*tilt)*(sum+2.*tilt));
  float secondary=exp(-11.*(sum-3.*tilt)*(sum-3.*tilt));
  float rim=max(0.,-dot(l,v));
  return colour*max(.06,diffuse)*RECIPROCAL_PI+
    (vec3(.039)*primary+colour*.26*secondary)*smoothstep(-.48,.5,dot(n,l))+
    sqrt(colour)*.12*rim*rim;
}
void main(){
  vec3 t=normalize(strand),v=normalize(viewRay),n=normalize(outward);
  vec3 fill=ambientLightColor;
  #if NUM_HEMI_LIGHTS > 0
    for(int i=0;i<NUM_HEMI_LIGHTS;i++)fill+=getHemisphereLightIrradiance(hemisphereLights[i],n);
  #endif
  vec3 light=vec3(0.);
  #if NUM_DIR_LIGHTS > 0
    for(int i=0;i<NUM_DIR_LIGHTS;i++)
      light+=directionalLights[i].color*fibreLight(t,v,n,directionalLights[i].direction);
  #endif
  float open=sqrt(max(exposure,0.));
  gl_FragColor=vec4(colour*fill*RECIPROCAL_PI*(.24+.76*open)+light*(.10+.90*open),1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

function makeSet(set,points,teintes,pose){
  const count=teintes.count,nodes=set.noeuds;
  if(![5,20].includes(nodes)||!count||count>24000||points.count!==nodes*count||
    points.isInterleavedBufferAttribute||teintes.isInterleavedBufferAttribute||
    !points.normalized||!teintes.normalized||points.itemSize!==4||teintes.itemSize!==4||
    !(points.array instanceof Uint16Array)||!(teintes.array instanceof Uint8Array)||
    !(set.grand>0)||!(set.vaut>0)||!Array.isArray(set.de)||set.de.length!==3||!set.de.every(Number.isFinite))
    throw new Error('Invalid People lead hair accessors');
  const rows=Math.ceil(points.count/1024),texels=new Uint16Array(1024*rows*4);
  texels.set(points.array);
  const texture=new DataTexture(texels,1024,rows,RGBAIntegerFormat,UnsignedShortType);
  texture.needsUpdate=true;
  const g=new InstancedBufferGeometry(),indices=[];
  for(let i=0;i<2*(nodes-1);i+=2)indices.push(i,i+1,i+2,i+1,i+3,i+2);
  g.setIndex(indices);
  g.setAttribute('dye',new InstancedBufferAttribute(teintes.array,4,true));
  const uniforms={...UniformsUtils.clone(UniformsLib.lights),curves:{value:texture},
    corner:{value:new Vector3().fromArray(set.de)},span:{value:set.grand},nodes:{value:nodes},
    widthScale:{value:1},...pose};
  const material=new ShaderMaterial({uniforms,vertexShader,fragmentShader,side:DoubleSide,lights:true});
  const mesh=new Mesh(g,material);
  mesh.name='People strands '+nodes;
  mesh.frustumCulled=false; // positions live in the lookup texture
  mesh.visible=false;
  return {mesh,update(pixels){
    const drawn=Math.min(count,Math.ceil(pixels*(nodes===20?22:34)));
    g.instanceCount=drawn;
    uniforms.widthScale.value=set.vaut*count/drawn;
  },dispose(){
    mesh.removeFromParent();
    g.dispose();
    texture.dispose();
    material.dispose();
  }};
}

// GLTFLoader resolves accessors referenced only through extras on demand.
// Ribbons remain visible while the data loads, on stage models without
// curves, and below the size at which the curves can be resolved.
export function createPeopleHair(gltf){
  const ribbons=gltf.scene.getObjectByName('hair');
  const sets=ribbons?.userData.this?.meches;
  if(!sets?.length)return {ready:Promise.resolve(),update(){},dispose(){}};
  const visible=ribbons.visible,head=ribbons.parent;
  const skull=ribbons.position.clone().negate(),centre=new Vector3();
  const inverse=new Matrix4(),pose={skull:{value:skull}};
  ribbons.updateWorldMatrix(true,false);
  const links=[['shoulders','Spine3'],['leftArm','LeftArm'],['rightArm','RightArm']].map(([key,name])=>{
    const bone=gltf.scene.getObjectByName(name)??gltf.scene.getObjectByName('Spine3')??head;
    bone.updateWorldMatrix(true,false);
    const bind=bone.matrixWorld.clone().invert().multiply(ribbons.matrixWorld);
    const matrix=new Matrix4();
    pose[key]={value:matrix};
    return {bone,bind,matrix};
  });
  const layers=[];
  // The generated ribbons carry the same bundle silhouette. Reuse their
  // buffers in the shadow pass only, including the shoulder deformation.
  const proxy=new Mesh(ribbons.geometry,ribbons.material);
  proxy.name='People hair shadow';
  proxy.layers.set(peopleHairShadowLayer);
  proxy.castShadow=true;
  proxy.frustumCulled=false;
  proxy.customDepthMaterial=new MeshDepthMaterial();
  proxy.customDepthMaterial.onBeforeCompile=shader=>{
    Object.assign(shader.uniforms,pose);
    shader.vertexShader=drapeGLSL+'\n'+shader.vertexShader.replace(
      '#include <begin_vertex>','vec3 transformed=drapeHair(position);');
  };
  function attach(mesh){
    mesh.matrix.copy(ribbons.matrix);
    mesh.matrixAutoUpdate=false;
    mesh.visible=false;
    mesh.renderOrder=ribbons.renderOrder;
    head.add(mesh);
  }
  let disposed=false,near=false;
  const read=id=>gltf.parser.getDependency('accessor',id);
  const ready=Promise.all(sets.map(set=>Promise.all([read(set.points),read(set.teintes)]))).then(data=>{
    if(disposed)return;
    for(const [i,[points,colours]] of data.entries()){
      const layer=makeSet(sets[i],points,colours,pose);
      attach(layer.mesh);
      layers.push(layer);
    }
    attach(proxy);
  }).catch(error=>{
    dispose();
    throw error;
  });
  function update(camera,viewportHeight){
    if(disposed||!layers.length)return;
    camera.updateWorldMatrix(true,false);
    ribbons.updateWorldMatrix(true,false);
    centre.setFromMatrixPosition(head.matrixWorld).applyMatrix4(camera.matrixWorldInverse);
    const depth=camera.isOrthographicCamera?1:-centre.z;
    const scale=centre.setFromMatrixScale(head.matrixWorld).y;
    const pixels=.11*scale*viewportHeight*camera.projectionMatrix.elements[5]/depth;
    near=visible&&pixels>(near?64:80);
    ribbons.visible=visible&&!near;
    proxy.visible=near&&ribbons.castShadow;
    if(near){
      inverse.copy(ribbons.matrixWorld).invert();
      for(const {bone,bind,matrix} of links){
        bone.updateWorldMatrix(true,false);
        matrix.copy(inverse).multiply(bone.matrixWorld).multiply(bind);
      }
    }
    for(const layer of layers){
      layer.mesh.visible=near;
      if(near)layer.update(pixels);
    }
  }
  function dispose(){
    if(disposed)return;
    disposed=true;
    ribbons.visible=visible;
    proxy.removeFromParent();
    proxy.customDepthMaterial.dispose();
    for(const layer of layers)layer.dispose();
  }
  return {ready,update,dispose};
}
