import {SCENE_PRIMITIVE_FIELDS} from './scene-primitive-fields.js';
import {SCENE_TABLE as T} from './scene-table.js';
import {isAssetCatalog,isAssetId} from './asset-catalog.js';
import {validateEnvironment,validatePost,validateShadow,validateExtraLight,LIGHT_KINDS_EXTRA} from './scene-environment-schema.js';
import {validateSceneEffects} from './scene-effects-schema.js';
import {placed} from './document-place.js';

// Field lists, limits and texture parameter ranges come from the table shared
// with the Rust optics parser (crates/optics/src/scene-table.json).
const L = T.limits;

const keys = s => new Set(s.split(' '));
const require = (ok, path, detail) => {if (!ok) throw new TypeError(path + ': ' + detail)};
const record = (v, allowed, p) => {
  require(v !== null && typeof v === 'object' && !Array.isArray(v), p, 'expected object');
  require(Object.keys(v).every(k => allowed.has(k)), p, 'unsupported field');
};
const num = (v, min, max) => Number.isFinite(v) && v >= min && v <= max;
const vec = (v, size, min, max) => Array.isArray(v) && v.length === size &&
  Array.from(v).every(n => num(n, min,max));
const list = (v, n, p) => {
  require(Array.isArray(v) && v.length <= n, p, 'expected at most ' + n + ' entries');
  return Array.from(v);
};
/** The rule of every node ID: lower case letters and digits, joined by single dots or dashes, 64 characters at most. */
export const isSceneId = v => typeof v === 'string' && v.length <= 64 && /^[a-z0-9]+([-.][a-z0-9]+)*$/.test(v);
const id = (v, p) => require(isSceneId(v), p, 'invalid id');
const field = (v, check, path) => {if (v !== undefined) require(check(v), path, 'invalid value')};
const addId = (map, row, p) => {id(row.id,p);require(!map.has(row.id),p,'duplicate id');map.set(row.id,row)};
const isBool = v => typeof v === 'boolean';
const isColor = v => (typeof v === 'string' && /^#?(?:[a-f0-9]{3}|[a-f0-9]{6})$/i.test(v)) || vec(v,3,0,1);
// Procedural texture generators live in procedural-texture.js; this is only admission.
function validateProcedural(q){
  record(q,keys(T.fields.procedural),'texture.procedural');
  const types=T.procedural.types;
  require(typeof q.type==='string'&&Object.hasOwn(types,q.type),'texture.type','unsupported procedural type');
  for (const k of ['color','colorA','colorB']) field(q[k],isColor,'texture.'+k);
  for (const [k,r] of Object.entries(T.procedural.params)) {
    field(q[k],v=>(!r.int||Number.isInteger(v))&&num(v,r.min,r.max),'texture.'+k);
    require(q[k]===undefined||k==='scale'||types[q.type].includes(k),'texture.'+k,'not applicable to '+q.type);
  }
  field(q.cutout,isBool,'texture.cutout');
}

export const textureSlots=m=>T.textureSlots.filter(k=>m[k]!==undefined);
/** Effective alpha mode: explicit, else derived (blend below opacity 1, mask above cutoff 0; legacy materials may be both). */
export const alphaMode=m=>m.alphaMode??((m.opacity??1)<1?'blend':(m.alphaCutoff??0)>0?'mask':'opaque');

// Material admission: PBR scalars, clearcoat/sheen, texture slots, mapping, vertex colors, alpha.
function validateMaterial(m,textures){
  record(m,keys(T.fields.material),'material');
  for (const [k,[lo,hi]] of Object.entries(T.materialRanges)) field(m[k],v=>num(v,lo,hi),'material.'+k);
  for (const k of ['baseColor','emissive','attenuationColor','sheenColor']) field(m[k],isColor,'material.'+k);
  for (const k of ['doubleSided','vertexColors']) field(m[k],isBool,'material.'+k);
  for (const k of ['mapping','alphaMode']) field(m[k],v=>T.enums[k].includes(v),'material.'+k);
  if (m.transmission>0) {
    require((m.opacity??1)===1&&(m.metallic??0)===0&&(m.alphaCutoff??0)===0&&(m.alphaMode??'opaque')==='opaque',
      'material.transmission','requires opacity 1, metallic 0 and alphaCutoff 0');
  } else {
    require(m.thickness===undefined&&m.attenuationColor===undefined&&m.attenuationDistance===undefined,
      'material.transmission','thickness and attenuation require positive transmission');
  }
  if (m.attenuationColor!==undefined||m.attenuationDistance!==undefined) {
    require(m.thickness>0&&m.attenuationColor!==undefined&&m.attenuationDistance!==undefined,
      'material.attenuation','supply attenuationColor and attenuationDistance with positive thickness');
  }
  require(m.clearcoatRoughness===undefined||m.clearcoat>0,'material.clearcoat','clearcoatRoughness requires positive clearcoat');
  require((m.sheenColor===undefined&&m.sheenRoughness===undefined)||m.sheen>0,'material.sheen','sheenColor and sheenRoughness require positive sheen');
  for (const k of T.textureSlots) field(m[k],v=>textures.has(v),'material.'+k);
  require(m.normalScale===undefined||m.normalTexture!==undefined,'material.normalScale','requires normalTexture');
  require(m.mapping!=='triplanar'||textureSlots(m).length>0,'material.mapping','triplanar needs a texture slot');
  require(m.mappingScale===undefined||m.mapping==='triplanar','material.mappingScale','requires triplanar mapping');
  // An explicit mode is exact. Without one, opacity and alphaCutoff keep their legacy
  // independent meaning (blend below opacity 1, alpha test above cutoff 0).
  const opacity=m.opacity??1, cutoff=m.alphaCutoff??0;
  if (m.alphaMode!==undefined) switch (m.alphaMode) {
    case 'opaque': require(opacity===1&&cutoff===0,'material.alphaMode','opaque requires opacity 1 and no alphaCutoff'); break;
    case 'blend': require(cutoff===0,'material.alphaMode','blend does not use alphaCutoff'); break;
    default: require(cutoff>0&&opacity===1,'material.alphaMode','mask requires positive alphaCutoff and opacity 1');
  }
}

/** The fields that a document may have at its root, and those of its camera and of a lamp. */
export const SCENE_FIELDS=Object.freeze({scene:'version title caption camera lights materials textures nodes environment post effects effectLimits',
  camera:'kind position target up fov near far left right bottom top zoom',
  light:'kind color intensity direction position distance decay castsShadow shadowExtent shadow angle penumbra skyColor groundColor'});
export const LIGHT_KINDS=Object.freeze(['ambient','directional','point',...LIGHT_KINDS_EXTRA]);

// A strict, network-free subset of PO's scene3d v2. Unsupported forms fail
// explicitly. Catalog-only models are never resolved by URL.
export function validateSceneV2(scene,{assetCatalog}={}) {
  record(scene,keys(SCENE_FIELDS.scene),'scene');
  require(scene.version === '2','version','expected 2');
  field(scene.title,v => typeof v === 'string' && v.length <= 120,'title');
  field(scene.caption,v => typeof v === 'string' && v.length <= 300,'caption');
  const textures = new Map(), materials = new Map(), nodes = new Map();
  list(scene.textures ?? [],L.textures,'textures').forEach((t,at) => placed('scene.textures['+at+']',t?.id,() => {
    record(t,keys(T.fields.texture),'texture');
    require(t.kind === 'procedural','texture.kind','only local procedural textures are supported');
    validateProcedural(t.procedural);
    addId(textures,t,'texture.id');
  }));
  list(scene.materials ?? [],L.materials,'materials').forEach((m,at) => placed('scene.materials['+at+']',m?.id,() => {
    validateMaterial(m,textures);
    addId(materials,m,'material.id');
  }));
  const dimensions=(p,names)=>{
    record(p,new Set(['kind',...names]),'primitive');
    for(const k of names)field(p[k],v=>num(v,.01,100),'primitive.'+k);
  };
  let total=0,labels=0,assets=0;
  // Charge the full decoded budget per node even when IDs repeat. Each
  // visual gets an independent scene graph and separate mutable rig.
  const assetBudget={bytes:32*1024*1024,vertices:L.assetVertices,triangles:L.assetTriangles,
    decodedBytes:96*1024*1024,texturePixels:12*1024*1024};
  const knownAssets=new Map();
  const sourceNodes=list(scene.nodes,L.nodes,'nodes');
  let instanced=0;
  require(sourceNodes.length>0,'nodes','expected at least one node');
  sourceNodes.forEach((n,at)=>placed('scene.nodes['+at+']',n?.id,()=>{
    record(n,keys(T.fields.node),'node');
    for(const k of ['visible','castsShadow','receivesShadow']) field(n[k],isBool,'node.'+k);
    field(n.parent,v=>typeof v==='string','node.parent');
    field(n.position,v=>vec(v,3,-1000,1000),'node.position');
    field(n.rotation,v=>vec(v,3,-360,360),'node.rotation');
    field(n.quaternion,v=>vec(v,4,-1,1)&&Math.abs(Math.hypot(...v)-1)<=1e-4,'node.quaternion');
    require(n.rotation===undefined||n.quaternion===undefined,'node','rotation and quaternion are exclusive');
    field(n.scale,v=>num(v,0.0001,100)||vec(v,3,0.0001,100),'node.scale');
    field(n.material,v=>materials.has(v),'node.material');
    if(n.instances!==undefined){
      require(n.asset===undefined,'node.instances','catalog assets cannot be instanced');
      const rows=list(n.instances,L.instances,'node.instances');
      instanced+=rows.length;
      require(instanced<=L.instancesTotal,'node.instances','scene instance budget exceeded');
      for(const row of rows){
        record(row,keys(T.fields.instance),'node.instances');
        field(row.position,v=>vec(v,3,-1000,1000),'instance.position');
        field(row.rotation,v=>vec(v,3,-360,360),'instance.rotation');
        field(row.scale,v=>num(v,0.0001,100)||vec(v,3,0.0001,100),'instance.scale');
      }
    }
    if(n.label!==undefined){
      field(n.label,v=>typeof v==='string'&&v.trim().length>0&&v.length<=120,'node.label');
      require(++labels<=64,'labels','label budget exceeded');
    }
    require([n.mesh,n.primitive,n.asset].filter(value=>value!==undefined).length===1,
      'node','expected exactly one mesh, primitive or asset');
    if(n.asset!==undefined){
      require(isAssetId(n.asset),'node.asset','invalid catalog ID');
      require(isAssetCatalog(assetCatalog),'node.asset','approved host asset catalog required');
      let metadata=knownAssets.get(n.asset);
      if(!metadata){
        metadata=assetCatalog.metadata(n.asset);
        require(metadata,'node.asset','unknown catalog ID');
        knownAssets.set(n.asset,metadata);
      }
      // One of the scene, where it says one, is worn by all of the asset in the place of its own.
      const material=materials.get(n.material);
      require(!material||metadata.uvs||material.mapping==='triplanar'||!textureSlots(material).length,
        'node.material','a textured material needs an asset that has texture coordinates');
      require(!material?.vertexColors||metadata.colors,'node.material','vertexColors requires an asset that has colors');
      require(++assets<=L.assets,'node.asset','asset instance budget exceeded');
      for(const field of Object.keys(assetBudget)){
        assetBudget[field]-=metadata[field];
        require(assetBudget[field]>=0,'node.asset','asset '+field+' budget exceeded');
      }
      addId(nodes,n,'node.id');
      return;
    }
    if(n.primitive!==undefined){
      const p=n.primitive;
      require(typeof p?.kind==='string'&&Object.hasOwn(SCENE_PRIMITIVE_FIELDS,p.kind),
        'primitive','Unsupported primitive');
      dimensions(p,SCENE_PRIMITIVE_FIELDS[p.kind]);
      const used=materials.get(n.material);
      require(!used||p.kind!=='arrow'||used.mapping==='triplanar'||!textureSlots(used).length,
        'primitive','procedural texture coordinates are not supported for arrows (use triplanar mapping)');
      require(!used?.vertexColors,'primitive','vertexColors requires an inline mesh with colors');
      addId(nodes,n,'node.id');
      return;
    }
    const m=n.mesh;
    record(m,keys(T.fields.mesh),'node.mesh');
    const positions=list(m.positions,L.meshPositions,'mesh.positions'), count=positions.length/3;
    require(count>=3&&Number.isInteger(count)&&positions.every(v=>num(v,-1000,1000)),'mesh.positions','expected finite xyz tuples');
    const ix=list(m.indices,L.meshIndices,'mesh.indices');
    require(ix.length>=3&&ix.length%3===0&&ix.every(v=>Number.isInteger(v)&&v>=0&&v<count),'mesh.indices','expected triangle indices within bounds');
    total+=positions.length+ix.length;
    require(total<=L.meshTotal,'scene','mesh budget exceeded');
    field(m.normals,v=>vec(v,positions.length,-1,1),'mesh.normals');
    field(m.uvs,v=>vec(v,count*2,-64,64),'mesh.uvs');
    field(m.colors,v=>vec(v,positions.length,0,1),'mesh.colors');
    field(m.winding,v=>T.enums['mesh.winding'].includes(v),'mesh.winding');
    field(m.material,v=>materials.has(v),'mesh.material');
    const material=materials.get(n.material??m.material);
    require(!material||m.uvs!==undefined||material.mapping==='triplanar'||!textureSlots(material).length,
      'mesh.uvs','required for textured material');
    require((m.colors!==undefined)===(material?.vertexColors===true),'mesh.colors','colors and a vertexColors material must be used together');
    addId(nodes,n,'node.id');
  }));
  sourceNodes.forEach((n,at)=>placed('scene.nodes['+at+']',n.id,()=>{
    const seen=new Set([n.id]);let parent=n.parent;
    while(parent!==undefined){
      require(nodes.has(parent)&&!seen.has(parent)&&seen.size<=L.parentDepth,'node.parent','unknown parent, cycle, or excessive depth');
      seen.add(parent);parent=nodes.get(parent).parent;
    }
  }));
  if(scene.camera!==undefined)placed('scene.camera',undefined,()=>{
    const c=scene.camera;
    record(c,keys(SCENE_FIELDS.camera),'camera');
    require(['perspective','orthographic'].includes(c.kind??'perspective'),'camera.kind','unsupported camera');
    for(const k of ['position','target','up']) field(c[k],v=>vec(v,3,-1000,1000),'camera.'+k);
    const eye=c.position??[4,3,6], [x,y,z]=(c.target??[0,0,0]).map((v,i)=>v-eye[i]);
    const [u,v,w]=c.up??[0,1,0];
    require(Math.hypot(y*w-z*v,z*u-x*w,x*v-y*u)>1e-6,'camera','degenerate camera direction/up');
    field(c.near,v=>num(v,0.001,10000),'camera.near');
    field(c.far,v=>num(v,0.002,100000),'camera.far');
    require((c.far??100)>(c.near??0.1),'camera','far must exceed near');
    if(c.kind==='orthographic'){
      for(const k of ['left','right','bottom','top']) field(c[k],v=>num(v,-1000,1000),'camera.'+k);
      field(c.zoom,v=>num(v,0.01,1000),'camera.zoom');
      require(c.fov===undefined&&(c.left??-3)<(c.right??3)&&(c.bottom??-3)<(c.top??3),'camera','invalid orthographic camera');
    }else{
      field(c.fov,v=>num(v,1,120),'camera.fov');
      require(['left','right','top','bottom','zoom'].every(k=>c[k]===undefined),'camera','unexpected perspective bounds');
    }
  });
  let shadowLights=0;
  list(scene.lights??[],16,'lights').forEach((l,at)=>placed('scene.lights['+at+']',undefined,()=>{
    record(l,keys(SCENE_FIELDS.light),'light');
    require(LIGHT_KINDS.includes(l.kind),'light.kind','unsupported light');
    field(l.color,isColor,'light.color');
    field(l.intensity,v=>num(v,0,100),'light.intensity');
    field(l.castsShadow,isBool,'light.castsShadow');
    field(l.shadowExtent,v=>num(v,1,100),'light.shadowExtent');
    if(l.castsShadow)require(l.kind==='directional'&&++shadowLights<=1,'light.castsShadow','only one directional shadow light is supported');
    require(l.shadowExtent===undefined||l.castsShadow===true,'light.shadowExtent','requires a shadow light');
    if(l.shadow!==undefined){
      require(l.kind==='directional'&&l.castsShadow===true,'light.shadow','requires a directional shadow light');
      validateShadow(l.shadow);
    }
    const extra=validateExtraLight(l);
    require(extra||(l.angle===undefined&&l.penumbra===undefined&&l.skyColor===undefined&&l.groundColor===undefined),
      'light','angle/penumbra/skyColor/groundColor are only for spot and hemisphere lights');
    require(l.kind!=='hemisphere'||(l.color===undefined),'light.color','hemisphere lights use skyColor/groundColor');
    require(l.kind!=='spot'||(l.skyColor===undefined&&l.groundColor===undefined),'light','spot lights do not use skyColor/groundColor');
    require(l.kind!=='hemisphere'||(l.angle===undefined&&l.penumbra===undefined),'light','hemisphere lights do not use angle/penumbra');
    if(extra){}
    else if(l.kind==='directional')
      require(vec(l.direction,3,-1000,1000)&&Math.hypot(...l.direction)>0,'light.direction','expected nonzero direction');
    else require(l.direction===undefined,'light.direction','only directional and spot lights use direction');
    if(l.kind==='hemisphere')require(['position','distance','decay'].every(k=>l[k]===undefined),'light','hemisphere lights have no position/distance/decay');
    else if(l.kind==='point'||l.kind==='spot'){
      field(l.position,v=>vec(v,3,-1000,1000),'light.position');
      field(l.distance,v=>num(v,0,10000),'light.distance');
      field(l.decay,v=>num(v,0,4),'light.decay');
    } else require(['position','distance','decay'].every(k=>l[k]===undefined),'light','only point and spot lights use position/distance/decay');
  }));
  placed('scene.environment',undefined,()=>validateEnvironment(scene.environment));
  placed('scene.post',undefined,()=>validatePost(scene.post));
  placed('scene.effects',undefined,()=>validateSceneEffects(scene.effects,new Set(nodes.keys()),scene.effectLimits));
  return scene;
}

