import * as THREE from 'three';
import {bodyShadow} from './body-shadow.js';
import {daylightGLSL} from '../../src/daylight.js';
import {treeAirGLSL,treeAirUniforms} from './landscape-light.js';
import {sunMapGLSL} from './sun-map.js';
import {waterfrontMaterial,finishGLSL,lime,masonry,gravel,timber,glass} from './waterfront-material.js';
import {streetArrays} from './district-mesh.js';

const vertexShader=treeAirGLSL+/* glsl */`
attribute vec4 coating;
attribute vec3 dye;
varying vec4 layer;
varying vec3 site,face,base,air,scatter;
void main(){
  site=(modelMatrix*vec4(position,1.)).xyz;
  base=dye;
  layer=coating;
  face=normal;
  vec3 ray=site-cameraPosition;
  float d=max(.001,length(ray));
  landscapeTransport(ray/d,d,air,scatter);
  gl_Position=projectionMatrix*viewMatrix*vec4(site,1.);
}`;
const fragmentShader=daylightGLSL+sunMapGLSL+/* glsl */`
varying vec4 layer;
varying vec3 site,face,base,air,scatter;
#define FOOT
${bodyShadow}
#ifdef PEDESTRIANS
uniform vec4 passerOrigin0,passerBounds0,passerJoints0[21];
uniform vec3 passerFeet0[4];
#if PEDESTRIANS > 1
uniform vec4 passerOrigin1,passerBounds1,passerJoints1[21];
uniform vec3 passerFeet1[4];
#endif
#endif
${finishGLSL}
void main(){
  vec3 n=normalize(face);
  vec3 view=normalize(cameraPosition-site);
  if(dot(n,view)<0.)n=-n;
  vec3 vis=dayVisibility(site.xz);
  vec2 shade=throughTrees(site+.065*n,.06,.085);
  vis.r*=mix(1.,shade.x,shade.y);
  float occlusion=swimmerShadow(site.xz,site.y);
  #ifdef PEDESTRIANS
  if(passerOrigin0.w>.5&&distance(site.xz,passerOrigin0.xz)<7.)
    occlusion=max(occlusion,walkerShadow(site-passerOrigin0.xyz,passerBounds0,passerJoints0,passerFeet0));
  #if PEDESTRIANS > 1
  if(passerOrigin1.w>.5&&distance(site.xz,passerOrigin1.xz)<7.)
    occlusion=max(occlusion,walkerShadow(site-passerOrigin1.xyz,passerBounds1,passerJoints1,passerFeet1));
  #endif
  #endif
  vis.r*=1.-occlusion;
  vis.g*=1.-.15*occlusion;
  vec2 uv=abs(n.y)>.65?site.xz:vec2(abs(n.z)>abs(n.x)?site.x:site.z,site.y);
  vec3 radiance;
  // Polished trim, vehicle paint and light fittings retain their own BRDF.
  if(layer.x>6.5){
    float f=dayFresnel(dot(view,n),mix(.04,.52,layer.z));
    radiance=daySurface(base,n,view,layer.y,vis)+
      dayHorizon(reflect(-view,n))*mix(vec3(1.),base,layer.z)*f*(1.-layer.y);
  }else{
    radiance=finishSurface(site,vec3(uv,layer.x),base,n,view,vis);
  }
  radiance+=base*layer.w*(1.-smoothstep(-.06,.22,sun.y));
  // Retain sole contact even in the shade of a canopy or a building.
  radiance=radiance*air*(1.-.35*smoothstep(.72,.98,occlusion))+scatter;
  gl_FragColor=vec4(cameraPosition.y<0.?radiance:dayDisplay(radiance),1.);
}`;

const finishes={wood:timber,brick:masonry,wall:lime,soil:gravel,road:gravel,sidewalk:lime,
  window:glass,window_lit:glass,glass,shop:glass};

// Split indices, not vertices. The same buffers serve the main pass,
// lake reflection and sun map. Bounds include triangles crossing blocks.
export function streetBlocks(plan,bytes){
  const {position,normal,color,index}=streetArrays(plan,bytes);
  const coating=new Float32Array(plan.vertexCount*4);
  for(const g of plan.groups){
    const kind=finishes[g.kind]??7;
    for(let i=g.start;i<g.start+g.count;i++){
      const v=index[i]*4;
      coating[v]=kind;coating[v+1]=g.roughness;coating[v+2]=g.metalness;coating[v+3]=g.emission;
    }
  }
  const attributes={
    position:new THREE.BufferAttribute(position,3),normal:new THREE.BufferAttribute(normal,3,true),
    dye:new THREE.BufferAttribute(color,3,true),coating:new THREE.BufferAttribute(coating,4),
  };
  const blocks=new Map();
  for(let i=0;i<index.length;i+=3){
    const a=3*index[i],b=3*index[i+1],c=3*index[i+2];
    const x=Math.floor((position[a]+position[b]+position[c])/96);
    const z=Math.floor((position[a+2]+position[b+2]+position[c+2])/96);
    const id=x+256*z;
    if(!blocks.has(id))blocks.set(id,[]);
    blocks.get(id).push(a/3,b/3,c/3);
  }
  return [...blocks.values()].map(indices=>{
    const geometry=new THREE.BufferGeometry(),box=new THREE.Box3(),p=new THREE.Vector3();
    for(const [key,value] of Object.entries(attributes))geometry.setAttribute(key,value);
    geometry.setIndex(new THREE.Uint32BufferAttribute(indices,1));
    for(const i of indices)box.expandByPoint(p.fromArray(position,3*i));
    geometry.boundingBox=box;
    geometry.boundingSphere=box.getBoundingSphere(new THREE.Sphere());
    return geometry;
  });
}

export function createTown(site,sun,light,sunMap,quays){
  const data=document.getElementById('nadir-district').textContent.trim();
  const bytes=Uint8Array.fromBase64?Uint8Array.fromBase64(data):Uint8Array.from(atob(data),c=>c.charCodeAt(0));
  const blocks=streetBlocks(site,bytes);
  const shared=quays?.mesh.material.uniforms;
  const cladding=shared?.cladding??{value:waterfrontMaterial()};
  const material=new THREE.ShaderMaterial({vertexShader,fragmentShader,side:THREE.DoubleSide,
    uniforms:{...treeAirUniforms(sun,light),...sunMap.uniforms,cladding,shopSheet:shared?.shopSheet??{value:null}}});
  const depth=new THREE.MeshDepthMaterial({side:THREE.DoubleSide,colorWrite:false});
  const group=new THREE.Group(),cast=new THREE.Group();
  for(const geometry of blocks){
    group.add(new THREE.Mesh(geometry,material));
    cast.add(new THREE.Mesh(geometry,depth));
  }
  group.position.set(site.x,site.y,site.z);
  cast.position.copy(group.position);
  sunMap.scene.add(cast);
  return {group,material,dispose(){
    cast.removeFromParent();
    for(const geometry of blocks)geometry.dispose();
    if(!shared)cladding.value.dispose();
    material.dispose();depth.dispose();
  }};
}
