// What the nodes of a document that show an asset are drawn by, and a catalogue that is decoded once, for scenes that are then
// built without waiting.
import {BufferGeometry,Color,ColorManagement,Float32BufferAttribute,Group,LinearSRGBColorSpace,Matrix3,Matrix4,Mesh,
  SRGBColorSpace,Uint32BufferAttribute,Vector3} from 'three';
import {toColor} from './scene-color.js';
import {DEFAULT_CLEAR} from './scene-environment.js';
import {isAssetCatalog} from './asset-catalog.js';
import {assetDecodeScheduler} from './asset-decode-pool.js';
import {disposeAssetRoots,lendAsset,lendMaterial} from './asset-scene-resources.js';
import {boundMeshes} from './figure-bounds.js';

const fail=message=>{throw new TypeError('scene assets: '+message);};
const shown=new WeakMap();
/** Says what the object of a node shows: the root of its asset. */
export const showAsset=(visual,root)=>{shown.set(visual,root);};
/** The meshes that a node is drawn by: itself, or those of the asset that it shows; none of the nodes under it. */
export const meshesOf=visual=>visual?.isMesh?[visual]:meshesUnder(shown.get(visual));
function meshesUnder(root){
  const meshes=[];
  root?.traverse(o=>{if(o.isMesh)meshes.push(o);});
  return meshes;
}
const stays=mesh=>!mesh.isSkinnedMesh&&!Object.keys(mesh.geometry.morphAttributes).length;

// Scope the fifth-power Schlick law of the tracer to the PBR lighting chunk.
// Three otherwise substitutes an exponential fit whose error is visible on
// smooth surfaces with a strong specular highlight over a normal map.
const LIGHTS='#include <lights_physical_pars_fragment>', END='#include <lights_fragment_end>', OUTPUT='#include <colorspace_fragment>';
const FRESNEL=`
float bitmapSchlick(float f0, float f90, float cosine){
  float x=1.-cosine, xx=x*x;
  return mix(f0,f90,xx*xx*x);
}
vec3 bitmapSchlick(vec3 f0, float f90, float cosine){
  float x=1.-cosine, xx=x*x;
  return mix(f0,vec3(f90),xx*xx*x);
}
#define F_Schlick bitmapSchlick
#include <lights_physical_pars_fragment>
#undef F_Schlick
`;
// The open-ray term of trace.rs for a uniform background. A real environment
// map already contributes that radiance. Rasterisation cannot see other meshes
// along this ray, so this is a backdrop reflection, not a scene reflection.
const BACKDROP=`
#include <lights_fragment_end>
#ifndef USE_ENVMAP
  float smoothness=1.-roughnessFactor;
  reflectedLight.indirectSpecular+=bitmapSky*diffuseColor.rgb*metalnessFactor*smoothness*smoothness;
#endif
`;
// Keep the full exponent of the sRGB transfer. A truncated 0.41666 can
// move a value across a half-byte boundary in the final display buffer.
const SRGB=`
gl_FragColor.rgb=mix(1.055*pow(max(gl_FragColor.rgb,vec3(0.)),vec3(1./2.4))-.055,
  gl_FragColor.rgb*12.92,lessThanEqual(gl_FragColor.rgb,vec3(.0031308)));
`;
const lit=new WeakSet();
/** Install once per imported opaque PBR material, including new LODs. */
export function lightBitmap(material,env){
  if(!material.isMeshStandardMaterial||material.isMeshPhysicalMaterial||material.transparent||material.alphaTest||
     !material.map||(!material.metalnessMap&&!material.normalMap)||lit.has(material))return;
  lit.add(material);
  const flat=!env?.sky||env.sky.mode==='color';
  const sky=flat&&env?.environmentLighting?.source!=='sky'?
    (env?.sky?.zenith===undefined?new Color(DEFAULT_CLEAR):toColor(env.sky.zenith)):null;
  const {onBeforeCompile}=material,key=material.customProgramCacheKey();
  material.onBeforeCompile=(shader,...rest)=>{
    onBeforeCompile.call(material,shader,...rest);
    if(!shader.fragmentShader.includes(LIGHTS)||!shader.fragmentShader.includes(END))
      throw new TypeError('Scene: missing Three bitmap lighting chunks');
    shader.fragmentShader=shader.fragmentShader.replace(LIGHTS,FRESNEL);
    if(shader.outputColorSpace===SRGBColorSpace&&ColorManagement.workingColorSpace===LinearSRGBColorSpace)
      shader.fragmentShader=shader.fragmentShader.replace(OUTPUT,SRGB);
    if(sky){
      shader.uniforms.bitmapSky={value:sky};
      shader.fragmentShader='uniform vec3 bitmapSky;\n'+shader.fragmentShader.replace(END,BACKDROP);
    }
  };
  material.customProgramCacheKey=()=>key+(sky?'/bitmap-flat':'/bitmap');
}

/**
 * The meshes of an asset as one geometry, where `root` has them: their points and their normals, and what all of them have of
 * the rest.
 */
export function joined(root,meshes){
  const names=[['position',3],['normal',3],['uv',2],['color',3]].filter(([name])=>meshes.every(({geometry})=>geometry.attributes[name]));
  const arrays=new Map(names.map(([name])=>[name,[]])),indices=[],back=new Matrix4(),place=new Matrix4(),covector=new Matrix3(),v=new Vector3();
  root.updateWorldMatrix(true,true);back.copy(root.matrixWorld).invert();
  let first=0;
  for(const {geometry,matrixWorld} of meshes){
    const {attributes,index}=geometry,{count}=attributes.position,flips=place.multiplyMatrices(back,matrixWorld).determinant()<0;
    covector.getNormalMatrix(place);
    for(const [name,items] of names){
      const from=attributes[name],into=arrays.get(name);
      for(let i=0;i<count;i++){
        if(name==='position'||name==='normal'){
          v.fromBufferAttribute(from,i);
          if(name==='position')v.applyMatrix4(place);else v.applyMatrix3(covector).normalize();
          into.push(v.x,v.y,v.z);
        }else for(let c=0;c<items;c++)into.push(from.getComponent(i,c));
      }
    }
    for(let i=0,n=index?.count??count;i<n;i+=3){
      const [a,b,c]=[0,1,2].map(k=>first+(index?index.getX(i+k):i+k));
      indices.push(...flips?[a,c,b]:[a,b,c]);
    }
    first+=count;
  }
  const geometry=new BufferGeometry();
  for(const [name,items] of names)geometry.setAttribute(name,new Float32BufferAttribute(arrays.get(name),items));
  geometry.setIndex(new Uint32BufferAttribute(indices,1));
  if(!geometry.attributes.normal)geometry.computeVertexNormals();
  return geometry;
}

/** What a node is drawn by as one geometry, and the object whose frame that is in; `own` where it was made for the asking. */
export function wholeOf(visual){
  const meshes=meshesOf(visual),[first]=meshes,root=shown.get(visual);
  return meshes.length===1||!meshes.every(stays)?{host:first,geometry:first.geometry,own:false}:{host:root,geometry:joined(root,meshes),own:true};
}

/**
 * Has all of a decoded asset wear one material of its document. What stays as it is becomes one mesh: a body that lets light
 * through is closed as a whole, whatever slots it was made of.
 */
export function wear(root,material){
  const meshes=meshesUnder(root);
  if(meshes.length>1&&meshes.every(stays)){
    const geometry=joined(root,meshes),{name}=meshes[0];
    disposeAssetRoots([root]);
    root.clear();
    root.add(boundMeshes(Object.assign(new Mesh(geometry),{name})));
  }
  lendMaterial(root,material);
}

const prepared=new WeakMap();
/**
 * Decodes assets of a catalogue once, for scenes that are then built, mounted or drawn without waiting, as often as one likes:
 * their `{assets}`. All of the catalogue, or those of `ids`; nothing that moves by itself. What is built of them shares their
 * geometries and their pictures: dispose of it before `dispose()`.
 */
export async function prepareSceneAssets(assetCatalog,{ids,signal,decodePool}={}){
  signal?.throwIfAborted();
  if(!isAssetCatalog(assetCatalog))fail('approved host asset catalog required');
  const decode=assetDecodeScheduler(decodePool),asked=ids??assetCatalog.list().map(({id})=>id),roots=new Map(),back=[];
  if(!Array.isArray(asked)||new Set(asked).size!==asked.length)fail('ids are some of those of the catalogue, once each');
  for(const id of asked){
    const metadata=assetCatalog.metadata(id);
    if(!metadata)fail('unknown catalog ID '+id);
    if(!metadata.still)fail(`asset ${id} moves by itself: build its scene with buildSceneV2WithAssets`);
  }
  const {loadAssetGlb}=await import('./asset-three.js'),pictures=new Map();
  try{
    for(const id of asked)await decode(async()=>{roots.set(id,(await loadAssetGlb(assetCatalog,id,{pictures})).scene);signal?.throwIfAborted();},signal);
    signal?.throwIfAborted();
  }catch(error){disposeAssetRoots([...roots.values()]);throw error;}
  for(const root of roots.values())back.push(lendAsset(root));
  // Those of several slots as one mesh, once a node wears one material over all of them.
  const wholes=new Map(),whole=id=>{
    if(!wholes.has(id)){
      const root=roots.get(id),meshes=meshesUnder(root),one=new Group();
      if(meshes.length>1){one.add(boundMeshes(Object.assign(new Mesh(joined(root,meshes),meshes[0].material),{name:meshes[0].name})));back.push(lendAsset(one));}
      wholes.set(id,meshes.length>1?one:root);
    }
    return wholes.get(id);
  };
  let disposed=false;
  const set=Object.freeze({assetCatalog,ids:Object.freeze([...asked]),
    dispose(){if(disposed)return;disposed=true;prepared.delete(set);for(const take of back)take();disposeAssetRoots([...roots.values(),...wholes.values()]);}});
  prepared.set(set,{roots,whole});
  return set;
}
/** The catalogue that a prepared set is of. */
export function catalogOf(assets){
  if(assets===undefined)return undefined;
  if(!prepared.has(assets))fail('expected what prepareSceneAssets returns, before it is disposed of');
  return assets.assetCatalog;
}
/** A copy of what each node of an admitted document shows, by the IDs of the nodes. Its materials are its own. */
export function placeAssets(source,assets){
  const placed=new Map(),{roots,whole}=prepared.get(assets),nodes=source.nodes.filter(node=>node.asset!==undefined);
  for(const {asset} of nodes)if(!roots.has(asset))fail(`asset ${asset} was not prepared`);
  for(const {id,asset,material} of nodes){
    const root=(material===undefined?roots.get(asset):whole(asset)).clone(),own=new Map(),copy=material=>{if(!own.has(material))own.set(material,material.clone());return own.get(material);};
    root.traverse(o=>{if(o.isMesh)o.material=Array.isArray(o.material)?o.material.map(copy):copy(o.material);});
    placed.set(id,{root,clips:[]});
  }
  return placed;
}
