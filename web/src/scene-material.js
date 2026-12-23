import {DoubleSide,MeshDepthMaterial,MeshPhysicalMaterial} from 'three';
import {alphaMode} from './scene-schema.js';
import {attenuationColor,toColor} from './scene-color.js';

// Texture slot -> [Three map property, texture usage]. Usage picks the colour
// space and the generated channels (see procedural-texture.js).
export const TEXTURE_SLOTS=Object.freeze({
  baseColorTexture:['map','color'],
  emissiveTexture:['emissiveMap','color'],
  normalTexture:['normalMap','normal'],
  roughnessTexture:['roughnessMap','data'],
  metallicTexture:['metalnessMap','data'],
});

// Triplanar sampling: object-space position and normal, three axis projections
// blended by |n|^4. Normal maps use whiteout blending, expressed in the view
// frame through the object axes (no tangents or UVs needed).
const GLSL=`
varying vec3 vTpPos;
varying vec3 vTpNormal;
varying vec3 vTpX;
varying vec3 vTpY;
varying vec3 vTpZ;
uniform float tpScale;
vec3 tpWeights(){vec3 w=pow(abs(normalize(vTpNormal)),vec3(4.0));return w/(w.x+w.y+w.z);}
vec4 tpSample(sampler2D t){
  vec3 w=tpWeights(),p=vTpPos*tpScale;
  return texture2D(t,p.zy)*w.x+texture2D(t,p.xz)*w.y+texture2D(t,p.xy)*w.z;
}
vec3 tpNormal(sampler2D t,float strength){
  vec3 w=tpWeights(),p=vTpPos*tpScale,n=normalize(vTpNormal);
  vec3 tx=texture2D(t,p.zy).xyz*2.0-1.0,ty=texture2D(t,p.xz).xyz*2.0-1.0,tz=texture2D(t,p.xy).xyz*2.0-1.0;
  tx.xy*=strength;ty.xy*=strength;tz.xy*=strength;
  tx=vec3(tx.xy+n.zy,abs(tx.z)*n.x);
  ty=vec3(ty.xy+n.xz,abs(ty.z)*n.y);
  tz=vec3(tz.xy+n.xy,abs(tz.z)*n.z);
  vec3 o=normalize(tx.zyx*w.x+ty.xzy*w.y+tz.xyz*w.z);
  return normalize(o.x*vTpX+o.y*vTpY+o.z*vTpZ);
}
`;
export const TRIPLANAR_PATCHES=Object.freeze([
  ['vertexShader','#include <common>','#include <common>\n'+GLSL.replace('uniform float tpScale;','').replace(/vec3 tpWeights[\s\S]*$/,'')],
  ['vertexShader','#include <begin_vertex>',`#include <begin_vertex>
vTpPos=position;vTpNormal=normal;
mat3 tpNormalMatrix=normalMatrix;
#ifdef USE_INSTANCING
  // SceneV2 instance matrices are positive-scale TRS. For orthogonal columns,
  // each inverse-transpose column is its original column / squared length.
  mat3 tpInstanceBasis=mat3(instanceMatrix);
  tpNormalMatrix=normalMatrix*mat3(
    tpInstanceBasis[0]/dot(tpInstanceBasis[0],tpInstanceBasis[0]),tpInstanceBasis[1]/dot(tpInstanceBasis[1],tpInstanceBasis[1]),tpInstanceBasis[2]/dot(tpInstanceBasis[2],tpInstanceBasis[2]));
#endif
vTpX=tpNormalMatrix[0];vTpY=tpNormalMatrix[1];vTpZ=tpNormalMatrix[2];`],
  ['fragmentShader','#include <common>','#include <common>\n'+GLSL],
  ['fragmentShader','#include <map_fragment>','#ifdef USE_MAP\ndiffuseColor*=tpSample(map);\n#endif'],
  ['fragmentShader','#include <emissivemap_fragment>','#ifdef USE_EMISSIVEMAP\ntotalEmissiveRadiance*=tpSample(emissiveMap).rgb;\n#endif'],
  ['fragmentShader','#include <roughnessmap_fragment>','float roughnessFactor=roughness;\n#ifdef USE_ROUGHNESSMAP\nroughnessFactor*=tpSample(roughnessMap).g;\n#endif'],
  ['fragmentShader','#include <metalnessmap_fragment>','float metalnessFactor=metalness;\n#ifdef USE_METALNESSMAP\nmetalnessFactor*=tpSample(metalnessMap).b;\n#endif'],
  ['fragmentShader','#include <normal_fragment_maps>','#ifdef USE_NORMALMAP\nnormal=tpNormal(normalMap,normalScale.x)*faceDirection;\n#endif'],
]);

/** Rewrite a Three shader program in place so mapped slots use object-space triplanar projection. */
export function applyTriplanar(shader,scale,patches=TRIPLANAR_PATCHES){
  shader.uniforms.tpScale={value:scale};
  for(const [stage,from,to] of patches){
    if(!shader[stage].includes(from))throw new TypeError('Triplanar patch target missing: '+from);
    shader[stage]=shader[stage].replace(from,to);
  }
}

/**
 * MeshPhysicalMaterial for a validated SceneV2 material. `texture(id,usage)`
 * resolves a procedural texture owned (and disposed) by the caller.
 */
export function createSceneMaterial(m,texture){
  const mode=alphaMode(m);
  const material=new MeshPhysicalMaterial({
    color:toColor(m.baseColor),metalness:m.metallic??0,roughness:m.roughness??.65,
    emissive:toColor(m.emissive??'000000'),emissiveIntensity:m.emissiveIntensity??1,ior:m.ior??1.5,
    transmission:m.transmission??0,thickness:m.thickness??0,
    attenuationColor:attenuationColor(m.attenuationColor),attenuationDistance:m.attenuationDistance??Infinity,
    opacity:m.opacity??1,transparent:mode==='blend',alphaTest:m.alphaMode===undefined?m.alphaCutoff??0:mode==='mask'?m.alphaCutoff:0,
    clearcoat:m.clearcoat??0,clearcoatRoughness:m.clearcoatRoughness??0,
    sheen:m.sheen??0,sheenColor:toColor(m.sheenColor??'ffffff'),
    ...(m.sheenRoughness!==undefined?{sheenRoughness:m.sheenRoughness}:{}),
    vertexColors:m.vertexColors===true,
    ...(m.doubleSided?{side:DoubleSide}:{}),
  });
  for(const [slot,[property,usage]] of Object.entries(TEXTURE_SLOTS)){
    if(m[slot]!==undefined)material[property]=texture(m[slot],usage);
  }
  if(m.normalScale!==undefined)material.normalScale.set(m.normalScale,m.normalScale);
  if(m.mapping==='triplanar'){
    const scale=m.mappingScale??1;
    material.onBeforeCompile=shader=>applyTriplanar(shader,scale);
    material.customProgramCacheKey=()=>'triplanar';
  }
  return material;
}

// A depth program reads the colour map alone, for its holes.
const SHADOW_PATCHES=TRIPLANAR_PATCHES.filter(([,from])=>/<(?:common|begin_vertex|map_fragment)>/.test(from));
/**
 * What a cut-out material that is projected casts its shadow with: Three looks its holes up by texture coordinates, which
 * are not where the surface has them. `undefined` for any other material.
 */
export function createSceneShadowMaterial(m){
  if(m.mapping!=='triplanar'||m.baseColorTexture===undefined||!(m.alphaCutoff>0))return undefined;
  const material=new MeshDepthMaterial(),scale=m.mappingScale??1;
  material.onBeforeCompile=shader=>applyTriplanar(shader,scale,SHADOW_PATCHES);
  material.customProgramCacheKey=()=>'triplanar-shadow';
  return material;
}
