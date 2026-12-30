// Fixed engine-authored qualification fixture. This is NOT a generic asset loader
// or a relaxation of the public catalogue; exact three-file digest allowlist,
// native semantic receipt and actual Three texture/node/light decode all required.
import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {admitParcelReceipt} from '../../src/parcel-admission.js';
import {waterfrontLots} from './waterfront.js';
import {createPlacement} from './placement.js';
export const TARGET='nadir/1/front/15/16383/16384/13721/waterfront/1/2/1';
const digests={
  'plan.json':'d81c33101ef6e38910f931678daeea881a88515d1f83a751ecd4184fbb699520',
  'receipt.json':'07255ada15ae8e75cf07fa1ba3da2b9af131335f44cb3347b298f13cc3a7220e',
  'level-0.glb':'d39448fb0379ed7011c2d2ab07ed72abef4b2125ecc86238618555fb3e1fb02d',
  'material-455.glb':'f549b3108a95d8078b2ce867877b0a2e26930d064413a2c290edbe60e91f84a2',
  'material-455-source.json':'95cc02f0c5c877fed2c822e5d4d4b584f005f79cb3946a0b42e498ab5643885a',
  'material-455-furnishing.json':'8a391c9ff45ad76884d932cb71497958915d582efabde4928a3e3067c5f43434',
};
async function fixed(name){
  if(!Object.hasOwn(digests,name))throw Error('Unexpected qualification file');
  const response=await fetch(new URL('./parcel-preview-assets/'+name,import.meta.url));
  if(!response.ok)throw Error('Missing native qualification file '+name);
  const bytes=await response.arrayBuffer();
  const sha=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
  if(sha!==digests[name])throw Error('Unapproved native fixture bytes '+name);
  return bytes;
}
const json=b=>JSON.parse(new TextDecoder().decode(b));
function inspect(raw,receipt,materialVariant=false){
  const view=new DataView(raw),n=view.getUint32(12,true);
  if((!materialVariant&&raw.byteLength!==receipt.native_glb_bytes)||view.getUint32(0,true)!==0x46546c67||view.getUint32(4,true)!==2||
    view.getUint32(8,true)!==raw.byteLength||view.getUint32(16,true)!==0x4e4f534a)throw Error('Wrong native GLB');
  const doc=json(raw.slice(20,20+n));
  // Known native fixture includes JPEGs and KHR native lights. Never fetch URI resources.
  for(const entry of [doc.buffers,doc.images])for(const x of entry??[]){
    if('uri' in x||'url' in x)throw Error('Native fixture resource reference refused');
  }
  if(doc.asset.generator!=='this-3d-places'||doc.nodes.filter(v=>Number.isSafeInteger(v.mesh)).length!==receipt.solids.length||
      doc.extensions?.KHR_lights_punctual?.lights?.length!==receipt.lamp_count+receipt.beam_count)throw Error('Native GLB receipt differs');
  for(const s of receipt.solids)if(doc.nodes[s.node].extras.placeObject!==s.object_id)throw Error('Unexpected native node ID');
  return doc;
}

// Native material-only comparison independently verifies geometry and light
// identity from the actual two binary assets. UV/material maps may differ;
// POSITION/NORMAL/indices and source objects/placement may not.
function compareNativeGeometry(a,ad,b,bd){
  const same=(x,y)=>JSON.stringify(x)===JSON.stringify(y);
  if(!same(ad.nodes,bd.nodes)||!same(ad.scenes,bd.scenes)||!same(ad.extensions,bd.extensions)||ad.meshes.length!==bd.meshes.length)
    throw Error('Material variant changes source objects, transforms or lights');
  function bytes(raw,doc,at){
    const acc=doc.accessors[at],view=doc.bufferViews[acc.bufferView];
    const sizes={5121:1,5123:2,5125:4,5126:4},n={SCALAR:1,VEC2:2,VEC3:3,VEC4:4}[acc.type]*sizes[acc.componentType];
    if(!n||view.byteStride&&view.byteStride!==n)throw Error('Unexpected native accessor stride');
    return [acc,new Uint8Array(raw,28+new DataView(raw).getUint32(12,true)+(view.byteOffset??0)+(acc.byteOffset??0),n*acc.count)];
  }
  let triangles=0,positions=0;
  for(let i=0;i<ad.meshes.length;i++){
    const am=ad.meshes[i].primitives,bm=bd.meshes[i].primitives;
    if(am.length!==bm.length)throw Error('Material primitive topology differs');
    for(let j=0;j<am.length;j++){
      const x=am[j],y=bm[j];
      for(const [kind,u,v] of [['position',x.attributes.POSITION,y.attributes.POSITION],['normal',x.attributes.NORMAL,y.attributes.NORMAL],['indices',x.indices,y.indices]]){
        const [aa,ab]=bytes(a,ad,u),[ba,bb]=bytes(b,bd,v);
        if(aa.count!==ba.count||aa.type!==ba.type||aa.componentType!==ba.componentType||ab.length!==bb.length||ab.some((v,i)=>v!==bb[i]))throw Error('Material variant changes '+kind);
        if(kind==='position')positions+=aa.count;
        if(kind==='indices')triangles+=aa.count/3;
      }
    }
  }
  return {positions,triangles,geometry:'byte-identical native POSITION/NORMAL and index arrays; same nodes and lights'};
}
const stable=v=>Array.isArray(v)?v.map(stable):v!==null&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,stable(v[k])])):v;
const bits=new DataView(new ArrayBuffer(8));
const binary64=v=>{bits.setFloat64(0,v,false);return bits.getBigUint64(0,false);};
const nearSource=(a,b)=>{
  if(!Number.isFinite(a)||!Number.isFinite(b)||Number.isInteger(a)||Number.isInteger(b)||Math.sign(a)!==Math.sign(b))return false;
  const x=binary64(a),y=binary64(b);return (x>y?x-y:y-x)<=4n;
};
const approximateSource=(a,b)=>{
  if(typeof a==='number'&&typeof b==='number')return a===b||nearSource(a,b);
  if(a===b)return true;
  if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))return false;
  const keys=Object.keys(a);return keys.length===Object.keys(b).length&&keys.every(k=>Object.hasOwn(b,k)&&approximateSource(a[k],b[k]));
};

// Stages complete render resources before changing a single preview index.
// Physical collisions are deliberately retained: fixed-camera witness, not playable entry.
export async function prepareParcelPreview(district,origin,variant="baseline"){
  const owner=district?.parcels.find(p=>p.id===TARGET),lot=waterfrontLots().find(l=>l.id===TARGET);
  if(!owner||!lot)throw Error('Actual accepted source parcel missing');
  const [planBytes,receiptBytes,baseline]=await Promise.all([fixed('plan.json'),fixed('receipt.json'),fixed('level-0.glb')]);
  const plan=json(planBytes),receipt=json(receiptBytes);
  const accepted=admitParcelReceipt(lot,plan,receipt,createPlacement(origin).project,owner.base);
  const before=inspect(baseline,receipt.levels[0]);
  let raw=baseline,doc=before,geometryComparison=null;
  if(variant==='materials455'){
    const [changed,source,furnishing]=await Promise.all([fixed('material-455.glb'),fixed('material-455-source.json'),fixed('material-455-furnishing.json')]);
    const oldPlan=structuredClone(plan);oldPlan.levels[0].fixtures=[];
    if(!approximateSource(oldPlan,json(source))||JSON.stringify(stable(plan.levels[0].fixtures))!==JSON.stringify(stable(json(furnishing).fixtures)))throw Error('Material variant source/furnishing changed');
    raw=changed;doc=inspect(raw,receipt.levels[0],true);
    geometryComparison=compareNativeGeometry(baseline,before,raw,doc);
  }else if(variant!=='baseline')throw Error('Unapproved native material variant');
  const manager=new THREE.LoadingManager();let imageError=false;
  manager.setURLModifier(url=>{if(!url.startsWith('blob:'))throw Error('Native qualification external URI refused');return url;});
  manager.onError=()=>{imageError=true;};
  const gltf=await new GLTFLoader(manager).parseAsync(raw,'');
  if(imageError)throw Error('Native qualification texture decode failed');
  const root=gltf.scene;
  const seen=new Map(),lights=[],materials=new Set();
  root.traverse(o=>{
    if(o.userData?.placeObject)seen.set(o.userData.placeObject,(seen.get(o.userData.placeObject)??0)+1);
    if(o.isLight)lights.push(o);
    if(o.isMesh){for(const m of Array.isArray(o.material)?o.material:[o.material])materials.add(m);}
  });
  const expected=new Map();
  for(const s of receipt.levels[0].solids)expected.set(s.object_id,(expected.get(s.object_id)??0)+1);
  if(seen.size!==expected.size||[...expected].some(([k,v])=>seen.get(k)!==v)||lights.length!==receipt.levels[0].lamp_count+receipt.levels[0].beam_count)
    throw Error('Native Three nodes or lights differ from receipt');
  let pictured=0;
  for(const m of materials){
    if(m.map){
      if(!m.map.image||!m.normalMap?.image||!m.roughnessMap?.image)throw Error('Missing native decoded PBR map');
      pictured++;
    }
  }
  if(pictured!==doc.materials.filter(m=>m.pbrMetallicRoughness?.baseColorTexture).length)throw Error('Native pictured materials missing');
  const [a,b]=owner.triangles;
  const old=district.mesh.geometry.index.array;
  const kept=new old.constructor(old.length-3*(b-a));
  kept.set(old.subarray(0,3*a));kept.set(old.subarray(3*b),3*a);
  const matrix=new THREE.Matrix4().set(...accepted.placement.rows,0,0,0,1);
  root.matrixAutoUpdate=false;root.matrix.copy(matrix);root.updateMatrixWorld(true);
  // Source daylight depth uses the same admitted interior mesh transform, not the removed filled box.
  const depth=new THREE.Group(),depthMaterial=new THREE.MeshDepthMaterial({side:THREE.DoubleSide,colorWrite:false});
  root.traverse(o=>{
    if(!o.isMesh)return;
    const m=new THREE.Mesh(o.geometry,depthMaterial);m.matrixAutoUpdate=false;m.matrix.copy(o.matrixWorld);depth.add(m);
  });
  const renderBuildings=district.buildings.map(b=>b.id!==TARGET?b:{...b,height:(plan.levels[0].clear_height_mm+plan.top_ceiling_mm)*.001});
  const result={root,depth,renderBuildings,accepted,plan,old,kept,owner,receipt:{
    id:TARGET,variant,glbSHA:digests[variant==='materials455'?'material-455.glb':'level-0.glb'],geometryComparison,oldTriangles:old.length/3,retainedTriangles:kept.length/3,omittedTriangles:b-a,
    sourceBuildings:district.buildings.length,decodedObjects:[...seen.values()].reduce((a,b)=>a+b,0),pictured,lights:lights.length,physical:'unchanged; fixed-camera preview only'
  },dispose(){
    depthMaterial.dispose();const textures=new Set();
    root.traverse(o=>{if(o.isMesh)o.geometry.dispose();});
    for(const m of materials){for(const v of Object.values(m))if(v?.isTexture)textures.add(v);m.dispose();}
    for(const t of textures)t.dispose();
  }};
  // Commit preview geometry only after actual render asset admission completes.
  district.mesh.geometry.setIndex(new THREE.BufferAttribute(kept,1));
  return result;
}
