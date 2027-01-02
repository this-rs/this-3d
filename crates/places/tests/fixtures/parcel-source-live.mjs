// Source-only check: node crates/places/tests/fixtures/parcel-source-live.mjs /absolute/path/to/source/web
// The parcel_consumer Rust test also streams its in-memory native receipts and GLBs here.
// Frozen source must be independently regenerated; synthetic solids are not valid evidence.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {planWaterfrontParcel} from './waterfront-plan.mjs';
import {sourcePlacement,admitParcelReceipt,retainUntilQualified} from './parcel-admission.mjs';
const web=process.argv[2];if(!web)throw Error('pass exact live waterfront web checkout');
const imported=path=>import(pathToFileURL(resolve(web,'examples/descent',path)));
const {waterfrontLots}=await imported('waterfront.js');
const {createPlacement}=await imported('placement.js');
const {radius}=await imported('planet-cell.js');
const frozen=JSON.parse(readFileSync(new URL('./waterfront-parcels.json',import.meta.url)));
const lots=waterfrontLots(),fronts=lots.filter(l=>l.frontage);
assert.equal(lots.length,frozen.accepted_lots);
assert.deepEqual(fronts.map(planWaterfrontParcel),frozen.parcels);
const cafes=fronts.filter(l=>l.frontage.openings.some(a=>a.cafe));
assert.equal(cafes.length,2);
const origin=(u,v)=>{
  const d=(u*u+v*v)/(4*radius*radius),k=1/(1+d),X=k*u/radius,Y=(1-d)*k,Z=k*v/radius;
  return {basis:[1-X*X/(1+Y),-X,-X*Z/(1+Y),X,Y,Z,-X*Z/(1+Y),-Z,1-Z*Z/(1+Y)],home:false};
};
let max=0;
for(const lot of cafes){
  const plan=planWaterfrontParcel(lot);
  for(const viewer of [undefined,origin(lot.u,lot.v),origin(lot.u-100,lot.v+100),origin(lot.u+500,lot.v-500)]){
    const map=createPlacement(viewer);
    const p=sourcePlacement(lot,plan,map.project,5);
    assert.equal(p.handedness,-1,'source chart reflection must be preserved');
    assert.equal(p.point(0,0,0)[1],5);
    assert.ok(p.maxError<=0.001);
    max=Math.max(max,p.maxError);
    const [w,d]=plan.size_mm.map(n=>n/1000);
    const a=p.point(0,0,0),b=p.point(w,0,d);
    assert.ok(Math.abs(Math.hypot(b[0]-a[0],b[2]-a[2])-Math.hypot(w,d))<1e-10);
  }
  // Native serde_json emits lexical object keys; semantics cannot depend on key order.
  const sorted=v=>Array.isArray(v)?v.map(sorted):v&&typeof v==='object'?
    Object.fromEntries(Object.keys(v).sort().map(k=>[k,sorted(v[k])])):v;
  assert.equal(sourcePlacement(lot,sorted(plan),createPlacement().project,5).id,lot.id);
  const old=Object.freeze({visual:'legacy shell',obstacles:'legacy parcel discs'});
  assert.equal(retainUntilQualified(old,null),old);
  assert.throws(()=>retainUntilQualified(old,{physicalThresholds:true,upperAccess:true}),/not yet qualified/);
  const next=(v,n)=>{const a=new DataView(new ArrayBuffer(8));a.setFloat64(0,v,false);a.setBigUint64(0,a.getBigUint64(0,false)+BigInt(n),false);return a.getFloat64(0,false);};
  const within=structuredClone(plan);within.source.w=next(plan.source.w,4);
  assert.equal(sourcePlacement(lot,within,createPlacement().project,5).id,lot.id);
  const outside=structuredClone(plan);outside.source.w=next(plan.source.w,5);
  assert.throws(()=>sourcePlacement(lot,outside,createPlacement().project,5),/source/);
  const map=createPlacement();
  for(const mutate of [
    p=>p.parcel_id+='x',p=>p.size_mm[0]+=2,p=>p.frame.x[0]+=.001,
    p=>p.levels[0].front_apertures[0].along_mm[0]+=1,p=>p.source.angle+=1e-8,
  ]){
    const bad=structuredClone(plan);mutate(bad);
    assert.throws(()=>sourcePlacement(lot,bad,map.project,5),/source/);
  }
  assert.throws(()=>sourcePlacement(lot,plan,(u,v)=>({x:u*1.1,z:v}),5),/metric/);
  // Check an interior point as well as the three basis points.
  const [u,v]=plan.frame.origin_m;
  const midpoint=[u+plan.size_mm[0]*plan.frame.x[0]/2000,v+plan.size_mm[0]*plan.frame.x[1]/2000];
  assert.throws(()=>sourcePlacement(lot,plan,(a,b)=>Math.hypot(a-midpoint[0],b-midpoint[1])<1e-8
    ? {x:NaN,z:0} : map.project(a,b),5),/corner mismatch/);
  assert.throws(()=>admitParcelReceipt(lot,plan,null,map.project,5),/wrong native receipt/);
}
console.log('Actual source: 61 accepted lots, 6 exact plans, two cafes × four real chart origins; max projected mm error',max*1000);
if(process.argv[3]==='--native'){
  const bytes=readFileSync(0);
  let cursor=bytes.indexOf(10)+1;
  assert.ok(cursor>0);
  const {receipt,plan}=JSON.parse(bytes.subarray(0,cursor-1));
  const lot=cafes.find(l=>l.id===plan.parcel_id);assert.ok(lot);
  const a=admitParcelReceipt(lot,plan,receipt,createPlacement().project,5);
  assert.equal(a.colliders.length,receipt.levels.reduce((n,l)=>n+l.solids.length,0));
  assert.equal(a.physicalThresholds,false);
  const previous=Object.freeze({visual:"original",obstacles:"original"});
  assert.equal(retainUntilQualified(previous,a),previous);
  assert.equal(a.upperAccess,false);
  assert.ok(a.colliders.some(c=>c.objectId.includes('/f/table-')));
  assert.ok(a.entrances.length>0);
  // Independent byte-level GLB audit; no admission bypass or browser decode claim.
  let materialCount=0, nodesChecked=0;
  const surfaces=new Set();
  for(const l of receipt.levels){
    const raw=bytes.subarray(cursor,cursor+l.native_glb_bytes);
    cursor+=l.native_glb_bytes;
    assert.equal(raw.length,l.native_glb_bytes);
    assert.equal(raw.readUInt32LE(0),0x46546c67);
    assert.equal(raw.readUInt32LE(4),2);
    assert.equal(raw.readUInt32LE(8),raw.length);
    const n=raw.readUInt32LE(12),doc=JSON.parse(raw.subarray(20,20+n));
    const binStart=28+n;
    assert.equal(raw.readUInt32LE(16),0x4e4f534a);
    assert.equal(raw.readUInt32LE(24+n),0x004e4942);
    assert.equal(doc.nodes.filter(v=>Number.isSafeInteger(v.mesh)).length,l.solids.length);
    assert.equal(doc.extensions?.KHR_lights_punctual?.lights?.length??0,l.lamp_count+l.beam_count);
    for(const s of l.solids){
      const node=doc.nodes[s.node];
      assert.equal(node.extras.placeObject,s.object_id);
      assert.deepEqual(node.rotation,[0,0,0,1]);assert.deepEqual(node.scale,[1,1,1]);
      const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];
      for(const prim of doc.meshes[node.mesh].primitives){
        const acc=doc.accessors[prim.attributes.POSITION],view=doc.bufferViews[acc.bufferView];
        assert.equal(acc.componentType,5126);assert.equal(acc.type,'VEC3');
        const stride=view.byteStride??12,offset=binStart+(view.byteOffset??0)+(acc.byteOffset??0);
        for(let i=0;i<acc.count;i++)for(let k=0;k<3;k++){
          const v=raw.readFloatLE(offset+i*stride+k*4)+node.translation[k];
          lo[k]=Math.min(lo[k],v);hi[k]=Math.max(hi[k],v);
        }
        const mat=doc.materials[prim.material];
        if(mat.extras?.surface==='wood'||mat.extras?.surface==='cut stone'){
          assert.ok(Number.isSafeInteger(prim.attributes.TEXCOORD_0));
          assert.ok(Number.isSafeInteger(mat.pbrMetallicRoughness.baseColorTexture.index));
          assert.ok(Number.isSafeInteger(mat.pbrMetallicRoughness.metallicRoughnessTexture.index));
          assert.ok(Number.isSafeInteger(mat.normalTexture.index));
          surfaces.add(mat.extras.surface);
          materialCount++;
        }
      }
      for(let k=0;k<3;k++){
        assert.ok(Math.abs(lo[k]*1000-s.min_mm[k])<.1,'GLB lower bound '+s.solid_id);
        assert.ok(Math.abs(hi[k]*1000-s.max_mm[k])<.1,'GLB upper bound '+s.solid_id);
      }
      nodesChecked++;
    }
    console.log('native GLB',l.key,raw.length,createHash('sha256').update(raw).digest('hex'));
  }
  assert.equal(cursor,bytes.length);
  assert.deepEqual(surfaces,new Set(['wood','cut stone']));
  console.log('native visual nodes',nodesChecked,'PBR primitives',materialCount);

  for(const mutate of [
    r=>r.levels[0].solids.pop(),
    r=>{const s=r.levels[0].solids.find(s=>s.object_id.endsWith('/front'));s.max_mm[0]+=1;},
    r=>r.levels[0].solids[0].node=r.levels[0].solids[1].node,
    r=>r.levels[0].apertures[0].along_mm[0]+=1,
  ]){
    const bad=structuredClone(receipt);mutate(bad);
    assert.throws(()=>admitParcelReceipt(lot,plan,bad,createPlacement().project,5));
  }
  console.log('Actual native solids admitted:',a.colliders.length,'entrances:',a.entrances.length,'no physics/threshold activation asserted.');
}
