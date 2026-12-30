import {
  AmbientLight, BoxGeometry, BufferGeometry, CapsuleGeometry, Color, CylinderGeometry, DirectionalLight,
  Float32BufferAttribute, Group, Mesh, MeshPhysicalMaterial,
  OrthographicCamera, PCFShadowMap,
  PerspectiveCamera, PlaneGeometry, PointLight, Scene, SphereGeometry,
  Uint32BufferAttribute, Vector2, Vector3, WebGLRenderer,
} from 'three';

import {frameScene,bindOrbit,orthographicFrustum} from './camera.js';
import {createSceneEffects} from './scene-effects.js';
import {validateSceneV2} from './scene-schema.js';
import {readCommittedBoxPresentation} from './committed-box-state.js';
import {disposeAssetRoots} from './asset-scene-resources.js';
import {assembledResources,assembledTotals,assembledLimits,requireAssembledFootprint} from './assembled-footprint.js';
import {toColor} from './scene-color.js';
import {proceduralTexture} from './procedural-texture.js';
import {castShadows,deepOf} from './shade.js';
import {createSceneMaterial,createSceneShadowMaterial,TEXTURE_SLOTS} from './scene-material.js';
import {createInstancedMesh} from './scene-instances.js';
import {boundMeshes} from './figure-bounds.js';
import {updateLevels} from './instance-lod.js';
import {assetDecodeScheduler} from './asset-decode-pool.js';
import {catalogOf,lightBitmap,meshesOf,placeAssets,showAsset,wear} from './scene-assets.js';
import {residencyAdmission} from './assembled-residency.js';
import {applyEnvironment,bakeSkyEnvironment,rendererSettings,extraLight,applyDirectionalShadow,shownBackground,DEFAULT_CLEAR} from './scene-environment.js';
import {createPost,postNeedsComposer} from './scene-post.js';
import {needsDepth} from './finish.js';
import {createClearBodies} from './clear-bodies.js';
import {createCaustics} from './caustics.js';
import {createTraced} from './rays-three.js';
import {detached} from './detached.js';
export {createAssembledSceneResidency} from './assembled-residency.js';
export {createAssetDecodePool} from './asset-decode-pool.js';
export {prepareSceneAssets} from './scene-assets.js';
export {validateSceneV2,orthographicFrustum};
export {alphaMode} from './scene-schema.js';
const require = (ok,path,detail)=>{if(!ok)throw new TypeError(path+': '+detail)};
const num = (v, min, max) => Number.isFinite(v) && v >= min && v <= max;
const tuple = v => new Vector3(...v);
const DEG = Math.PI / 180;
// Quality is a host decision. It does not change the document, camera or materials.
function qualityOptions(quality='standard',instanceLod=false){
  require(quality==='standard'||quality==='high','quality','expected standard or high');
  require(typeof instanceLod==='boolean','instanceLod','expected a boolean');
  return {high:quality==='high',instanceLod};
}

/**
 * What a line of points, each as far from the axis as it is high, makes when it turns around Y. Each of its sides has corners of
 * its own: where two meet is an edge, and nothing round. One that narrows to a point is cut in rows, for its corners there look
 * one way each and what is between them does not.
 */
function turned(line,segments){
  const positions=[],normals=[],uvs=[],indices=[];
  for(let k=1;k<line.length;k++){
    const [[a,low],[b,high]]=[line[k-1],line[k]],long=Math.hypot(b-a,high-low),out=(high-low)/long,up=(a-b)/long,rows=out>0&&b===0?6:1,first=positions.length/3;
    for(let i=0;i<=segments;i++)for(let j=0;j<=rows;j++){
      const turn=2*Math.PI*i/segments,sin=Math.sin(turn),cos=Math.cos(turn),far=a+(b-a)*j/rows,at=first+i*(rows+1)+j;
      positions.push(far*sin,low+(high-low)*j/rows,far*cos);normals.push(out*sin,up,out*cos);uvs.push(i/segments,(k-1+j/rows)/(line.length-1));
      if(i<segments&&j<rows)indices.push(at,at+rows+1,at+1,at+1,at+rows+1,at+rows+2);
    }
  }
  const geometry=new BufferGeometry();
  for(const [name,list,items] of [['position',positions,3],['normal',normals,3],['uv',uvs,2]])geometry.setAttribute(name,new Float32BufferAttribute(list,items));
  return Object.assign(geometry.setIndex(indices),{parameters:{segments}});
}
// The selected quality is the fixed geometry or the ceiling for adaptive detail.
const detailOf=high=>high?3:1;
function makePrimitive(p,high,detail=detailOf(high)){
  switch(p.kind){
    case 'box': return new BoxGeometry(p.width??1,p.height??1,p.depth??1);
    case 'sphere': return new SphereGeometry(p.radius??.5,[12,24,48,128][detail],[8,16,32,80][detail]);
    case 'cylinder': return new CylinderGeometry(p.radius??.5,p.radius??.5,p.height??1,[12,24,48,96][detail]);
    case 'capsule': return new CapsuleGeometry(p.radius??.5,2*(p.halfHeight??.5),[4,8,12,16][detail],[12,24,48,64][detail]);
    case 'quad': return new PlaneGeometry(p.width??1,p.height??1);
    case 'plane': return new PlaneGeometry(p.width??1,p.depth??1).rotateX(-Math.PI/2);
    case 'arrow': {
      const l=p.length??1,r=p.radius??l*.035;
      return turned([[0,-l/2],[r,-l/2],[r,l*.17],[r*2.6,l*.17],[0,l/2]],high?96:24);
    }
    default: throw new TypeError('Unsupported primitive');
  }
}

// Primitive and inline-mesh callers remain synchronous, and those whose assets were decoded before. What is built, and goes on
// reading its document, has one of its own: whoever wrote this one may go on writing in it.
export const buildSceneV2=(document,options)=>build(detached(document,'scene'),options);
function build(source,{quality,instanceLod,assets}={}){
  validateSceneV2(source,{assetCatalog:catalogOf(assets)});
  const options=qualityOptions(quality,instanceLod);
  if(!assets)return assemble(source,new Map(),options);
  const placed=placeAssets(source,assets);
  try{return {...assemble(source,placed,options),assets:placed};}
  catch(error){disposeAssetScenes(placed);throw error;}
}
const furnishers=new WeakMap();
/** Has another root, with its clips, be what a node of a built scene shows, by the `assets` of that scene. The one of before is given back. */
export function replaceAsset(assets,id,root,clips=[]){return furnishers.get(assets)(id,root,clips);}

function disposeAssetScenes(assets){
  disposeAssetRoots(Array.from(assets.values(),asset=>asset.root));
  assets.clear();
}

async function buildWithAssets(source,assetCatalog,signal,decodePool,limits,admit,options){
  signal?.throwIfAborted();
  validateSceneV2(source,{assetCatalog});
  const decode=assetDecodeScheduler(decodePool),assets=new Map(),pictures=new Map();
  function discard(error){
    disposeAssetScenes(assets);
    signal?.throwIfAborted();
    throw error;
  }
  try{
    if(source.nodes.some(n=>n.asset!==undefined)){
      // Only asset-aware calls resolve the Three GLTF addon.
      const {loadAssetGlb}=await import('./asset-three.js');
      for(const node of source.nodes){
        if(node.asset===undefined)continue;
        signal?.throwIfAborted();
        await decode(async()=>{
          try{
            const {scene:root,animations:clips}=await loadAssetGlb(assetCatalog,node.asset,{pictures});
            // Keep ownership even when the signal aborted during the decode.
            // Retire canceled roots before the decode slot can be reused.
            assets.set(node.id,{root,clips});
            signal?.throwIfAborted();
          }catch(error){discard(error);}
        },signal);
        signal?.throwIfAborted();
      }
    }
    const {measure,...built}=assemble(source,assets,options,true);
    try{
      const resources=measure();
      const footprint=assembledTotals(resources);
      requireAssembledFootprint(footprint,limits);
      signal?.throwIfAborted();
      const release=admit?.(resources);
      return {...built,assets,footprint,dispose(){
        try{built.dispose();}finally{release?.();}
      }};
    }catch(error){built.dispose();throw error;}
  }catch(error){discard(error);}
}

function acceptBuiltScene(built,signal){
  if(signal?.aborted){
    built.dispose();
    signal.throwIfAborted();
  }
  return built;
}

// Catalog-only visual assets require an explicit asynchronous entry point.
export async function buildSceneV2WithAssets(source,{assetCatalog,signal,decodePool,limits,residency,quality,instanceLod}={}){
  signal?.throwIfAborted();
  const built=await buildWithAssets(detached(source,'scene'),assetCatalog,signal,decodePool,assembledLimits(limits),residencyAdmission(residency),qualityOptions(quality,instanceLod));
  return acceptBuiltScene(built,signal);
}

function assemble(source,assets,{high,instanceLod},measure=false){
  const scene=new Scene(), objects=new Map(), geometries=new Set();
  const instances=[],batches=[];
  const fallback=new MeshPhysicalMaterial({color:0xb8c6df,roughness:.65});
  // One Three texture per (definition, usage): colour is sRGB, data and normal maps are linear.
  // A definition no material references is still built as colour, so it stays owned and measured.
  const usages=new Map((source.textures??[]).map(t=>[t.id,new Set()]));
  for(const m of source.materials??[])for(const [slot,[,usage]] of Object.entries(TEXTURE_SLOTS))
    if(m[slot]!==undefined)usages.get(m[slot]).add(usage);
  const textures=new Map();
  for(const t of source.textures??[])for(const usage of usages.get(t.id).size?usages.get(t.id):['color'])
    textures.set(t.id+'/'+usage,proceduralTexture(t.procedural,high,usage));
  const texture=(id,usage)=>textures.get(id+'/'+usage);
  const materials=new Map((source.materials??[]).map(m=>[m.id,createSceneMaterial(m,texture)]));
  const shades=new Map((source.materials??[]).map(m=>[m.id,createSceneShadowMaterial(m)]));
  // What an asset is decoded as wears the material of its node, if that has one, and casts and receives shadows as the node does.
  const furnish=(spec,visual,root)=>{
    const material=materials.get(spec.material),shade=shades.get(spec.material);
    if(material)wear(root,material);
    root.traverse(o=>{
      if(!o.isMesh)return;
      if(!material){
        if(Array.isArray(o.material)){
          for(const slot of o.material)lightBitmap(slot,source.environment);
        }else lightBitmap(o.material,source.environment);
      }
      o.castShadow=spec.castsShadow??false;o.receiveShadow=spec.receivesShadow??false;
      if(shade)o.customDepthMaterial=shade;
    });
    visual.add(root);showAsset(visual,root);
  };
  for(const spec of source.nodes){
    const asset=assets.get(spec.id);
    let visual;
    if(asset){
      visual=new Group();
      furnish(spec,visual,asset.root);
    }else{
      const m=spec.mesh, geometry=m?new BufferGeometry():makePrimitive(spec.primitive,high);
      if(m){
        geometry.setAttribute('position',new Float32BufferAttribute(m.positions,3));
        if(m.uvs)geometry.setAttribute('uv',new Float32BufferAttribute(m.uvs,2));
        if(m.colors)geometry.setAttribute('color',new Float32BufferAttribute(m.colors,3));
        const indices=Uint32Array.from(m.indices);
        if(m.winding==='cw')for(let i=0;i<indices.length;i+=3)[indices[i+1],indices[i+2]]=[indices[i+2],indices[i+1]];
        geometry.setIndex(new Uint32BufferAttribute(indices,1));
        if(m.normals)geometry.setAttribute('normal',new Float32BufferAttribute(m.normals,3));else geometry.computeVertexNormals();
      }
      geometries.add(geometry);
      const material=materials.get(spec.material??m?.material)??fallback;
      visual=boundMeshes(spec.instances?createInstancedMesh(geometry,material,spec.instances):new Mesh(geometry,material));
      if(spec.instances){
        instances.push(visual);
        if(instanceLod&&spec.instances.length&&['sphere','cylinder','capsule'].includes(spec.primitive?.kind)){
          // Allocate before admission. All levels share the original bounding sphere.
          const levels=Array.from({length:detailOf(high)},(_,i)=>makePrimitive(spec.primitive,high,i));
          for(const level of levels)geometries.add(level);
          levels.push(geometry);
          batches.push({mesh:visual,levels,radius:geometry.boundingSphere.radius,current:-1});
        }
      }
      visual.castShadow=spec.castsShadow??false;visual.receiveShadow=spec.receivesShadow??false;
      const shade=shades.get(spec.material??m?.material);if(shade)visual.customDepthMaterial=shade;
    }
    visual.name=spec.id;visual.position.fromArray(spec.position??[0,0,0]);
    if(spec.quaternion)visual.quaternion.fromArray(spec.quaternion).normalize();
    else if(spec.rotation)visual.rotation.set(...spec.rotation.map(x=>x*DEG),'XYZ');
    if(Array.isArray(spec.scale))visual.scale.fromArray(spec.scale);else visual.scale.setScalar(spec.scale??1);
    visual.visible=spec.visible??true;objects.set(spec.id,visual);
  }
  for(const spec of source.nodes) (objects.get(spec.parent)??scene).add(objects.get(spec.id));
  const c=source.camera??{};
  const camera=c.kind==='orthographic'
    ?new OrthographicCamera(c.left??-3,c.right??3,c.top??3,c.bottom??-3,c.near??.1,c.far??100)
    :new PerspectiveCamera(c.fov??45,1,c.near??.1,c.far??100);
  if(c.kind==='orthographic')camera.zoom=c.zoom??1;
  const target=tuple(c.target??[0,0,0]);
  camera.position.fromArray(c.position??[4,3,6]);camera.up.fromArray(c.up??[0,1,0]);camera.lookAt(target);
  const effects=source.effects?.length?createSceneEffects(source.effects,objects,scene,source.effectLimits,source.environment?.sky):undefined;
  const lamps=new Group();scene.add(lamps);let shade;
  for(const l of source.lights??[{kind:'ambient',intensity:1.6},{kind:'directional',direction:[-3,-5,-3],intensity:2}]){
    const color=toColor(l.color), intensity=l.intensity??1;
    if(l.kind==='ambient')lamps.add(new AmbientLight(color,intensity));
    if(l.kind==='point'){
      const light=new PointLight(color,intensity,l.distance??0,l.decay??2);
      light.position.fromArray(l.position??[0,3,0]);lamps.add(light);
    }
    if(l.kind==='directional'){
      const light=new DirectionalLight(color,intensity);
      light.position.copy(tuple(l.direction).normalize().negate().multiplyScalar(5));
      if(l.castsShadow){
        const extent=l.shadowExtent??8;
        light.castShadow=true;light.position.multiplyScalar(Math.max(1,extent/5));
        const size=high?2048:1024,away=light.position.length(),deep=deepOf(extent);
        light.shadow.mapSize.set(size,size);
        // As deep above the origin as under it: what is higher than the light stands casts its shadow too.
        Object.assign(light.shadow.camera,{left:-extent,right:extent,bottom:-extent,top:extent,near:away-deep,far:away+deep});
        light.shadow.camera.updateProjectionMatrix();
      }
      applyDirectionalShadow(light,l.shadow,l.shadowExtent??8);
      if(l.castsShadow)shade=[light,l.shadowExtent??8];
      lamps.add(light,light.target);
    }
    if(l.kind==='spot'||l.kind==='hemisphere'){
      const light=extraLight(l);
      lamps.add(light);if(light.target)lamps.add(light.target);
    }
  }
  if(shade)castShadows(scene,...shade);
  if(assets.size)furnishers.set(assets,(id,root,clips)=>{
    const visual=objects.get(id),{root:old}=assets.get(id);
    visual.remove(old);
    furnish(source.nodes.find(node=>node.id===id),visual,root);
    effects?.rehost(visual);
    if(shade)castShadows(root,...shade);
    assets.set(id,{root,clips});
    return old;
  });
  const environment=applyEnvironment(scene,source.environment);
  let disposed=false;
  // Capture the authored geometry once; never infer active collision geometry
  // from a view's previous scale or interpolate it independently of physics.
  const sceneGeometryKey=JSON.stringify(source);
  const boxVisuals=new Map(source.nodes.filter(node=>node.primitive?.kind==='box'&&
    node.instances===undefined&&node.parent===undefined&&(node.scale===undefined||node.scale===1))
    .map(node=>[node.id,[node.primitive.width,node.primitive.height,node.primitive.depth]]));
  const syncCommittedBox=(world,id,expectedTick)=>{
    require(!disposed,'scene','disposed');
    const sample=readCommittedBoxPresentation(world,sceneGeometryKey,id,expectedTick);
    const base=boxVisuals.get(id), visual=objects.get(id);
    require(base&&visual?.isMesh,
      'box presentation','stale or unavailable committed box');
    visual.position.fromArray(sample.position);
    visual.quaternion.fromArray(sample.rotation);
    visual.scale.fromArray(sample.halfExtents.map((v,i)=>2*v/base[i]));
    visual.updateMatrixWorld(true);
    return sample;
  };
  const updateInstanceLod=(width,height,observer)=>{
    require(!disposed,'scene','disposed');
    require(Number.isFinite(width)&&width>0&&Number.isFinite(height)&&height>0,'instanceLod','expected positive drawing buffer dimensions');
    return batches.length>0&&updateLevels(batches,camera,width,height,shade?.[0].shadow,observer);
  };
  // An external player camera can opt into the same subpixel criterion for
  // individual primitives. The host owns the temporary levels, separate
  // from assembly. Repeated radii share their coarser buffers.
  const createPrimitiveLod=()=>{
    require(!disposed,'scene','disposed');
    const managed=[],cache=new Map();
    for(const {id,primitive:p,instances:rows} of source.nodes){
      if(!['sphere','capsule','cylinder'].includes(p?.kind)||rows&&instanceLod)continue;
      const mesh=objects.get(id),geometry=mesh?.geometry;
      if(!geometry||!geometries.has(geometry)||mesh.material?.wireframe)continue;
      const key=[p.kind,p.radius,p.height,p.halfHeight].join('/');
      if(!cache.has(key))cache.set(key,Array.from({length:detailOf(high)},(_,i)=>makePrimitive(p,high,i)));
      if(!geometry.boundingSphere)geometry.computeBoundingSphere();
      managed.push({mesh,levels:[...cache.get(key),geometry],radius:geometry.boundingSphere.radius,current:-1});
    }
    return {
      update(view,width,height,shadow){
        require(!disposed,'scene','disposed');
        require(Number.isFinite(width)&&width>0&&Number.isFinite(height)&&height>0,'primitiveLod','expected positive drawing buffer dimensions');
        return managed.length>0&&updateLevels(managed,view,width,height,shadow);
      },
      dispose(){
        for(const {mesh,levels} of managed)if(levels.includes(mesh.geometry))mesh.geometry=levels[levels.length-1];
        for(const levels of cache.values())for(const level of levels)level.dispose();
        managed.length=0;cache.clear();
      },
    };
  };
  return {scene,camera,target,objects,environment,syncCommittedBox,updateInstanceLod,createPrimitiveLod,...(effects?{effects}:{}),
    ...(measure?{measure:()=>assembledResources(scene,[...materials.values(),fallback],textures.values(),geometries)}:{}),
    dispose(){
    if(disposed)return;disposed=true;environment.dispose();
    effects?.dispose();
    // Three releases instance attributes on the mesh's own dispose event.
    for(const mesh of instances)mesh.dispose();
    instances.length=batches.length=0;
    for(const item of [...geometries,...materials.values(),...shades.values(),fallback,...textures.values()]) item?.dispose();
    geometries.clear();
    disposeAssetScenes(assets);
    for(const light of lamps.children)light.shadow?.dispose();
    objects.clear();scene.clear();
  }};
}

// Explicit rendering keeps scheduling and UI in the host, not the package.
export function mountSceneV2(canvas,source,options={}){
  const document=detached(source,'scene');
  return mountScene(canvas,document,build(document,options),options);
}

export async function mountSceneV2WithAssets(canvas,source,{assetCatalog,signal,decodePool,limits,residency,...options}={}){
  signal?.throwIfAborted();
  const document=detached(source,'scene');
  const built=await buildWithAssets(document,assetCatalog,signal,decodePool,assembledLimits(limits),residencyAdmission(residency),qualityOptions(options.quality,options.instanceLod));
  return mountScene(canvas,document,acceptBuiltScene(built,signal),options);
}

// Three's dispose() leaves on the context a few objects its renderer made for
// itself (four one-texel textures and three framebuffer objects in r187). A
// canvas that is remounted would collect them without bound. So a mount
// counts every WebGL object created on its context, from before the renderer
// exists, and deletes whatever is still alive once scene and renderer are
// gone. Nothing stays patched afterwards.
const GL_OBJECTS=[['createTexture','deleteTexture'],['createFramebuffer','deleteFramebuffer'],['createRenderbuffer','deleteRenderbuffer'],
  ['createBuffer','deleteBuffer'],['createVertexArray','deleteVertexArray'],['createProgram','deleteProgram'],['createShader','deleteShader'],
  ['createSampler','deleteSampler'],['createQuery','deleteQuery'],['createTransformFeedback','deleteTransformFeedback']];
const trackedContexts=new WeakSet();
function trackContext(gl){
  // Two mounts on one context cannot tell their objects apart: the second is left alone.
  if(!gl||trackedContexts.has(gl))return null;
  trackedContexts.add(gl);
  const proto=Object.getPrototypeOf(gl),live=new Map(),gone=new WeakSet();
  for(const [create,destroy] of GL_OBJECTS){
    if(typeof proto[create]!=='function')continue;
    gl[create]=function(...args){const object=proto[create].apply(gl,args);if(object)live.set(object,destroy);return object;};
    gl[destroy]=function(object){live.delete(object);if(!gone.has(object))return proto[destroy].call(gl,object);};
  }
  return {
    // A lost context takes its objects with it: they are not the next one's to delete.
    forget(){for(const object of live.keys())gone.add(object);live.clear();},
    sweep(){
      for(const [create,destroy] of GL_OBJECTS){delete gl[create];delete gl[destroy];}
      for(const [object,destroy] of live)proto[destroy].call(gl,object);
      live.clear();trackedContexts.delete(gl);
    },
  };
}
/** Build the renderer with its context watched from the first object on. */
function createTrackedRenderer(canvas,antialias){
  const own=Object.hasOwn(canvas,'getContext'),previous=canvas.getContext;
  let tracker=null,seen=false;
  canvas.getContext=function(...args){
    const gl=previous.apply(canvas,args);
    if(gl&&!seen){seen=true;tracker=trackContext(gl);}
    return gl;
  };
  try{return {renderer:new WebGLRenderer({canvas,antialias,alpha:false}),tracker};}
  catch(error){tracker?.sweep();throw error;}
  finally{if(own)canvas.getContext=previous;else delete canvas.getContext;}
}

// A canvas goes on looking at as many places of a pixel as it was first asked to: a scene that asks for another number is drawn
// apart, and then shown on it. One that a browser does not smooth, though it was asked to, is left as that browser wants it.
const firstAsked=new WeakMap();
/** The one lamp that casts shadows. */
function lampOf(scene){
  let lamp=null;
  scene.traverse(object=>{if(object.isDirectionalLight&&object.castShadow)lamp=object;});
  return lamp;
}

/** What lets through of a scene, its effects as of their last `update`, and whether any of it shows at this moment. */
function createVeils(scene,effects){
  const veils=[];
  scene.traverse(object=>{if([object.material].flat().some(m=>m?.transparent))veils.push(object);});
  const shown=object=>{for(let p=object;p;p=p.parent)if(!p.visible)return false;return true;};
  return {show:()=>effects?.shows||veils.some(shown)};
}

function mountScene(canvas,source,built,{overlay,orbit=false,autoFrame=false,quality,light='screen',facets=16,samples=4,instanceLod,shadowUpdates='auto'}={}){
  const high=quality==='high';
  let renderer,tracker=null,detach=()=>{},listening=false;
  const forgetContext=()=>tracker?.forget();
  const labels=[];
  const shadows=(source.lights??[]).some(l=>l.castsShadow===true);
  const lamp=shadows?lampOf(built.scene):null;
  const cached=shadowUpdates==='manual'?lamp?.shadow:null;
  let shadowLayers;
  const invalidateShadows=()=>{
    require(!stopped,'renderer','disposed');
    if(cached)cached.needsUpdate=true;
  };
  let post=null,baked={dispose(){}},viewport=null,clearBodies=null,caustics=null,traced=null;
  // What the document says of clear bodies. What an asset lets through by a material of its own stays with Three.
  const clear=source.nodes.flatMap(node=>meshesOf(built.objects.get(node.id))).filter(mesh=>mesh.material.transmission>0);
  const veils=createVeils(built.scene,built.effects),toned=(source.environment?.toneMapping??'none')!=='none'&&!built.environment.skyMesh;
  // Under a finish, light is mixed as light. On the canvas a fog, and what lets through, would be mixed as the screen shows
  // it, and be another picture: such a scene goes through light too, for as long as one of its veils shows. So does an
  // empty background seen through a clear body, when there are tones to give it.
  // A ray sees all of that by itself, and what it brings back is light already.
  // Letters are drawn over it by the page all the same.
  const mixes=light!=='traced'||(source.effects??[]).some(e=>e.enabled!==false&&e.text!==undefined), finished=postNeedsComposer(source.post)||mixes&&(built.scene.fog!==null||toned&&clear.length>0);
  let apart=false;
  const composed=()=>{
    if(!finished&&!apart&&!(mixes&&veils.show()))return null;
    if(!post){
      const size=renderer.getSize(new Vector2()),ratio=renderer.getPixelRatio();
      post=createPost(renderer,built.scene,built.camera,source.post,{samples,told:built.effects?.misty,before:target=>built.effects?.ready(renderer,target)});
      post.resize(size.x,size.y,ratio);
    }
    return post;
  };
  const applyClearColor=()=>{
    viewport=null; // A restored context must reapply the next resize, even at the same size.
    caustics?.forget();
    renderer.setClearColor(DEFAULT_CLEAR);
    const tone=rendererSettings(source.environment);
    renderer.toneMapping=tone.toneMapping;renderer.toneMappingExposure=tone.exposure;
    renderer.shadowMap.enabled=shadows;
    // The map belongs to the WebGL context. Rebuild on the first frame and
    // after context restoration, even if the camera and scene stood still.
    if(cached){cached.autoUpdate=false;cached.needsUpdate=true;}
    if(high){
      // Three's screen-space transmission samples the full drawing buffer.
      renderer.transmissionResolutionScale=1;
      renderer.shadowMap.type=PCFShadowMap;
    }
  };
  const skylight=()=>{baked.dispose();baked=bakeSkyEnvironment(renderer,built.scene,source.environment);};
  // The light of the sky was drawn: it went with the context.
  const restore=()=>{applyClearColor();skylight();};
  const cleanup=()=>{
    try{
      detach();
      if(listening){
        canvas.removeEventListener('webglcontextrestored',restore);
        canvas.removeEventListener('webglcontextlost',forgetContext);
      }
      for(const [,element] of labels)element.remove();
      labels.length=0;
      traced?.dispose();clearBodies?.dispose();caustics?.dispose();post?.dispose();baked.dispose();
    }finally{
      // Scene first: its programs, buffers and textures are deleted by a renderer that still listens.
      try{built.dispose();}finally{try{renderer?.dispose();}finally{tracker?.sweep();}}
    }
  };
  const screen=new Vector3(),forward=new Vector3();
  const updateLabels=()=>{
    if(!labels.length)return;
    built.camera.getWorldDirection(forward);
    for(const [mesh,el] of labels){
      mesh.getWorldPosition(screen);
      const inFront=screen.clone().sub(built.camera.position).dot(forward)>0;
      screen.project(built.camera);
      let visible=true;for(let p=mesh;p;p=p.parent)visible&&=p.visible;
      el.hidden=!visible||!inFront||Math.max(Math.abs(screen.x),Math.abs(screen.y),Math.abs(screen.z))>1;
      if(el.hidden)continue;
      el.style.left=(50+50*screen.x)+'%';el.style.top=(50-50*screen.y)+'%';
    }
  };
  let stopped=false,aspect=1,sized=false,fitted=false,orthoHalf;
  const started=typeof performance!=='undefined'?performance.now():0;
  // Effects follow an explicit time (seconds) when given, else wall-clock since mount.
  const draw=(time)=>{
    require(!stopped,'renderer','disposed');
    const seconds=Number.isFinite(time)?time:(performance.now()-started)/1000;
    built.effects?.update(seconds,built.camera);
    if(instanceLod&&canvas.width&&canvas.height)built.updateInstanceLod(canvas.width,canvas.height);
    if(cached&&shadowLayers!==built.camera.layers.mask){
      shadowLayers=built.camera.layers.mask;
      invalidateShadows();
    }
    caustics?.update();clearBodies?.update();traced?.update();
    const through=composed(),{background}=built.scene;
    traced?.wear();
    try{
      if(through)through.render(seconds);
      else if(!toned||background?.isTexture)renderer.render(built.scene,built.camera);
      else{
        built.scene.background=shownBackground(source.environment,background??new Color(DEFAULT_CLEAR));
        try{renderer.render(built.scene,built.camera);}finally{built.scene.background=background;}
      }
    }finally{traced?.bare();}
    updateLabels();
  };
  try{
    require(shadowUpdates==='auto'||shadowUpdates==='manual','shadowUpdates','expected auto or manual');
    require(['screen','followed','traced'].includes(light),'light','expected screen, followed or traced');
    require(samples===1||samples===4,'samples','expected 1 or 4');
    const made=createTrackedRenderer(canvas,samples>1);
    renderer=made.renderer;tracker=made.tracker;
    const context=renderer.getContext();
    if(!firstAsked.has(context))firstAsked.set(context,samples);
    apart=samples===1?context.getContextAttributes?.()?.antialias===true:firstAsked.get(context)===1;
    // The context may have served another renderer: start from known GL state, not from what it left.
    renderer.resetState();
    applyClearColor();
    skylight();
    composed();
    const gathers=(source.lights??[]).find(l=>l.shadow?.caustics), casters=clear.filter(mesh=>mesh.castShadow&&!mesh.isInstancedMesh);
    if(gathers&&casters.length)caustics=createCaustics(renderer,built.scene,lamp,casters,{size:gathers.shadow.mapSize??1024});
    if(light==='followed')clearBodies=createClearBodies(renderer,built.scene,built.camera,clear,{facets,sky:built.environment.skyMesh});
    if(light==='traced')traced=createTraced(source,built.objects,built.scene,built.camera,{renderer,facets,caustics,effects:built.effects,sky:built.environment.skyMesh,empty:new Color(DEFAULT_CLEAR),deep:needsDepth(source.post)});
    // Reapply view settings after Three rebuilds the renderer on restore.
    canvas.addEventListener('webglcontextrestored',restore);
    canvas.addEventListener('webglcontextlost',forgetContext);listening=true;
    if(overlay){
      for(const node of source.nodes){
        if(!node.label)continue;
        const element=overlay.ownerDocument.createElement('span');
        element.textContent=node.label;
        Object.assign(element.style,{position:'absolute',pointerEvents:'none',transform:'translate(-50%, -50%)'});
        element.dataset.sceneLabel=node.id;
        labels.push([built.objects.get(node.id),element]);overlay.append(element);
      }
    }
    detach=orbit?bindOrbit(canvas,built.camera,built.target,()=>{if(sized)draw()}):()=>{};
  }catch(error){
    cleanup();
    throw error;
  }
  const fit=()=>{
    require(!stopped,'renderer','disposed');
    // The sky has no place: it must not enter the framing bounds.
    const sky=built.environment.skyMesh;
    if(sky)sky.visible=false;
    try{fitted=frameScene(built.scene,built.camera,built.target,aspect);}finally{if(sky)sky.visible=true;}
    if(fitted&&built.camera.isOrthographicCamera)orthoHalf=built.camera.top*Math.min(1,aspect);
    return fitted;
  };
  return {...built,fit,invalidateShadows,
    resize(width,height,pixelRatio){
      require(!stopped,'renderer','disposed');
      if(pixelRatio===undefined){
        const dpr=high?canvas.ownerDocument?.defaultView?.devicePixelRatio:1;
        pixelRatio=Number.isFinite(dpr)?Math.min(2,Math.max(1,dpr)):1;
      }
      require(num(width,1,4096)&&num(height,1,4096)&&num(pixelRatio,.25,2),'viewport','unsupported size');
      if(viewport?.width===width&&viewport.height===height&&viewport.pixelRatio===pixelRatio&&
         canvas.width===Math.floor(width*pixelRatio)&&canvas.height===Math.floor(height*pixelRatio))return;
      // setPixelRatio also sets the previous size. Commit the new drawing buffer only once.
      renderer.setDrawingBufferSize(width,height,pixelRatio);
      post?.resize(width,height,pixelRatio);
      viewport={width,height,pixelRatio};
      const previousAspect=aspect;
      aspect=width/height;
      if(autoFrame&&(!sized||(!built.camera.isOrthographicCamera&&aspect<previousAspect))){sized=true;fit();if(fitted)return;}
      sized=true;
      if(built.camera.isPerspectiveCamera)built.camera.aspect=width/height;
      else if(fitted&&orthoHalf!==undefined){
        const h=orthoHalf/Math.min(1,aspect);
        Object.assign(built.camera,{top:h,bottom:-h,left:-h*aspect,right:h*aspect});
      }else Object.assign(built.camera,orthographicFrustum(source.camera,width,height));
      built.camera.updateProjectionMatrix();
    },
    render:time=>draw(time),
    dispose(){
      if(stopped)return;
      stopped=true;cleanup();
    },
  };
}
