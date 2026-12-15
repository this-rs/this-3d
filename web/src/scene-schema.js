import {SCENE_PRIMITIVE_FIELDS} from './scene-primitive-fields.js';
import {isAssetCatalog,isAssetId} from './asset-catalog.js';
import {validateEnvironment,validatePost,validateShadow,validateExtraLight,LIGHT_KINDS_EXTRA} from './scene-environment-schema.js';
import {validateSceneEffects} from './scene-effects-schema.js';

const UNIT = ['metallic','roughness','opacity','alphaCutoff','transmission'];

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
const id = (v, p) => require(typeof v === 'string' && v.length <= 64 && /^[a-z0-9]+([-.][a-z0-9]+)*$/.test(v), p, 'invalid id');
const field = (v, check, path) => {if (v !== undefined) require(check(v), path, 'invalid value')};
const addId = (map, row, p) => {id(row.id,p);require(!map.has(row.id),p,'duplicate id');map.set(row.id,row)};
const isBool = v => typeof v === 'boolean';
const isColor = v => (typeof v === 'string' && /^#?(?:[a-f0-9]{3}|[a-f0-9]{6})$/i.test(v)) || vec(v,3,0,1);
// A strict, network-free subset of PO's scene3d v2. Unsupported forms fail
// explicitly. Catalog-only models are never resolved by URL.
export function validateSceneV2(scene,{assetCatalog}={}) {
  record(scene,keys('version title caption camera lights materials textures nodes environment post effects'),'scene');
  require(scene.version === '2','version','expected 2');
  field(scene.title,v => typeof v === 'string' && v.length <= 120,'title');
  field(scene.caption,v => typeof v === 'string' && v.length <= 300,'caption');
  const textures = new Map(), materials = new Map(), nodes = new Map();
  for (const t of list(scene.textures ?? [],16,'textures')) {
    record(t,keys('id kind procedural'),'texture');
    require(t.kind === 'procedural','texture.kind','only local procedural textures are supported');
    record(t.procedural,keys('type color colorA colorB scale'),'texture.procedural');
    const q=t.procedural;
    require(['solid','checker','gradient'].includes(q.type),'texture.type','unsupported procedural type');
    for (const k of ['color','colorA','colorB']) field(q[k],isColor,'texture.'+k);
    field(q.scale,v=>Number.isInteger(v)&&num(v,1,64),'texture.scale');
    addId(textures,t,'texture.id');
  }
  for (const m of list(scene.materials ?? [],64,'materials')) {
    record(m,keys('id baseColor metallic roughness opacity alphaCutoff emissive emissiveIntensity ior doubleSided baseColorTexture '+
      'transmission thickness attenuationColor attenuationDistance'),'material');
    for(const k of UNIT) field(m[k],v=>num(v,0,1),'material.'+k);
    for(const k of ['baseColor','emissive']) field(m[k],isColor,'material.'+k);
    field(m.emissiveIntensity,v=>num(v,0,64),'material.emissiveIntensity');
    field(m.ior,v=>num(v,1,2.333),'material.ior');
    field(m.thickness,v=>num(v,0,100),'material.thickness');
    field(m.attenuationColor,isColor,'material.attenuationColor');
    field(m.attenuationDistance,v=>num(v,1e-6,1e6),'material.attenuationDistance');
    if(m.transmission>0){
      require((m.opacity??1)===1&&(m.metallic??0)===0&&(m.alphaCutoff??0)===0,
        'material.transmission','requires opacity 1, metallic 0 and alphaCutoff 0');
    }else{
      require(m.thickness===undefined&&m.attenuationColor===undefined&&m.attenuationDistance===undefined,
        'material.transmission','thickness and attenuation require positive transmission');
    }
    if(m.attenuationColor!==undefined||m.attenuationDistance!==undefined){
      require(m.thickness>0&&m.attenuationColor!==undefined&&m.attenuationDistance!==undefined,
        'material.attenuation','supply attenuationColor and attenuationDistance with positive thickness');
    }
    field(m.doubleSided,isBool,'material.doubleSided');
    field(m.baseColorTexture,v=>textures.has(v),'material.baseColorTexture');
    addId(materials,m,'material.id');
  }
  const dimensions=(p,names)=>{
    record(p,new Set(['kind',...names]),'primitive');
    for(const k of names)field(p[k],v=>num(v,.01,100),'primitive.'+k);
  };
  let total=0,labels=0,assets=0;
  // Charge the full decoded budget per node even when IDs repeat. Each
  // visual gets an independent scene graph and separate mutable rig.
  const assetBudget={bytes:32*1024*1024,vertices:240_000,triangles:320_000,
    decodedBytes:96*1024*1024,texturePixels:12*1024*1024};
  const knownAssets=new Map();
  const sourceNodes=list(scene.nodes,256,'nodes');
  require(sourceNodes.length>0,'nodes','expected at least one node');
  for(const n of sourceNodes){
    record(n,keys('id parent position rotation quaternion scale mesh primitive asset label material visible castsShadow receivesShadow'),'node');
    for(const k of ['visible','castsShadow','receivesShadow']) field(n[k],isBool,'node.'+k);
    field(n.parent,v=>typeof v==='string','node.parent');
    field(n.position,v=>vec(v,3,-1000,1000),'node.position');
    field(n.rotation,v=>vec(v,3,-360,360),'node.rotation');
    field(n.quaternion,v=>vec(v,4,-1,1)&&Math.abs(Math.hypot(...v)-1)<=1e-4,'node.quaternion');
    require(n.rotation===undefined||n.quaternion===undefined,'node','rotation and quaternion are exclusive');
    field(n.scale,v=>num(v,0.0001,100)||vec(v,3,0.0001,100),'node.scale');
    field(n.material,v=>materials.has(v),'node.material');
    if(n.label!==undefined){
      field(n.label,v=>typeof v==='string'&&v.trim().length>0&&v.length<=120,'node.label');
      require(++labels<=64,'labels','label budget exceeded');
    }
    require([n.mesh,n.primitive,n.asset].filter(value=>value!==undefined).length===1,
      'node','expected exactly one mesh, primitive or asset');
    if(n.asset!==undefined){
      require(isAssetId(n.asset),'node.asset','invalid catalog ID');
      require(isAssetCatalog(assetCatalog),'node.asset','approved host asset catalog required');
      require(n.material===undefined,'node.material','catalog assets keep their own materials');
      let metadata=knownAssets.get(n.asset);
      if(!metadata){
        metadata=assetCatalog.metadata(n.asset);
        require(metadata,'node.asset','unknown catalog ID');
        knownAssets.set(n.asset,metadata);
      }
      require(++assets<=32,'node.asset','asset instance budget exceeded');
      for(const field of Object.keys(assetBudget)){
        assetBudget[field]-=metadata[field];
        require(assetBudget[field]>=0,'node.asset','asset '+field+' budget exceeded');
      }
      addId(nodes,n,'node.id');
      continue;
    }
    if(n.primitive!==undefined){
      const p=n.primitive;
      require(typeof p?.kind==='string'&&Object.hasOwn(SCENE_PRIMITIVE_FIELDS,p.kind),
        'primitive','Unsupported primitive');
      dimensions(p,SCENE_PRIMITIVE_FIELDS[p.kind]);
      require(n.material===undefined||!materials.get(n.material)?.baseColorTexture||p.kind!=='arrow',
        'primitive','procedural texture coordinates are not supported for arrows');
      addId(nodes,n,'node.id');
      continue;
    }
    const m=n.mesh;
    record(m,keys('positions normals uvs indices winding material'),'node.mesh');
    const positions=list(m.positions,196608,'mesh.positions'), count=positions.length/3;
    require(count>=3&&Number.isInteger(count)&&positions.every(v=>num(v,-1000,1000)),'mesh.positions','expected finite xyz tuples');
    const ix=list(m.indices,393216,'mesh.indices');
    require(ix.length>=3&&ix.length%3===0&&ix.every(v=>Number.isInteger(v)&&v>=0&&v<count),'mesh.indices','expected triangle indices within bounds');
    total+=positions.length+ix.length;
    require(total<=900000,'scene','mesh budget exceeded');
    field(m.normals,v=>vec(v,positions.length,-1,1),'mesh.normals');
    field(m.uvs,v=>vec(v,count*2,-64,64),'mesh.uvs');
    field(m.winding,v=>v==='cw'||v==='ccw','mesh.winding');
    field(m.material,v=>materials.has(v),'mesh.material');
    const material=materials.get(n.material??m.material);
    require(!material?.baseColorTexture||m.uvs!==undefined,'mesh.uvs','required for textured material');
    addId(nodes,n,'node.id');
  }
  for(const n of nodes.values()){
    const seen=new Set([n.id]);let parent=n.parent;
    while(parent!==undefined){
      require(nodes.has(parent)&&!seen.has(parent)&&seen.size<=32,'node.parent','unknown parent, cycle, or excessive depth');
      seen.add(parent);parent=nodes.get(parent).parent;
    }
  }
  if(scene.camera!==undefined){
    const c=scene.camera;
    record(c,keys('kind position target up fov near far left right bottom top zoom'),'camera');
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
  }
  let shadowLights=0;
  for(const l of list(scene.lights??[],16,'lights')){
    record(l,keys('kind color intensity direction position distance decay castsShadow shadowExtent shadow angle penumbra skyColor groundColor'),'light');
    require(['ambient','directional','point',...LIGHT_KINDS_EXTRA].includes(l.kind),'light.kind','unsupported light');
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
  }
  validateEnvironment(scene.environment);
  validatePost(scene.post);
  validateSceneEffects(scene.effects,new Set(nodes.keys()));
  return scene;
}

