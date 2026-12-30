// CPU admission + actual native GPU pixel owner gate for the rich source world.
// No generated pixels; the actual CLUS cluster/material and GLB owner records
// identify each material visible in a native .seen readback.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
const [mode, root] = process.argv.slice(2);
assert.ok(mode==='prepare'||mode==='verify');
assert.ok(root);
const read = p => JSON.parse(fs.readFileSync(path.join(root,p),'utf8'));
const bytes = p => fs.readFileSync(path.join(root,p));
const write = (p,v) => fs.writeFileSync(path.join(root,p),JSON.stringify(v));
const sha = p => createHash('sha256').update(bytes(p)).digest('hex');
const scene=read('scene/scene.json'), receipt=read('scene/receipt.json'), plan=read('parcel/source.json'), manifest=read('source/source.json');
const rich=receipt.richProgramme;
assert.equal(rich.edition,'source-room-rich-programme/1');
assert.equal(rich.source_parcel,plan.parcel_id);assert.equal(plan.parcel_id,manifest.id);
assert.equal(rich.native_glb_triangles,rich.native_clus_finest_triangles);
assert.ok(rich.native_glb_triangles>109447);
assert.equal(rich.choice.values.length,16);
assert.ok(rich.native_parts.some(p=>p.retired_exact_zero_area_triangles>0));
for(const p of rich.native_parts){
  assert.equal(p.source_triangles_before_admission,p.triangles+p.retired_exact_zero_area_triangles);
  if(p.authored_metric_chart)assert.equal(p.retired_exact_zero_area_triangles,0);
}
assert.equal(manifest.terrain.independentSourceTriangles,396882);assert.equal(manifest.terrain.independentSelectedTriangles,159901);
assert.equal(manifest.terrain.staticFloorTriangles,3);assert.ok(manifest.terrain.staticMaxUnderfloorMm<-110);
assert.equal(manifest.district.sourceBuildings,61);assert.equal(manifest.district.omitted,'7398:8114');
assert.ok(receipt.interiorMirrorErrorMm<.001);
assert.equal(scene.things.length,3);assert.equal(scene.lamps.length,2);
assert.deepEqual(scene.files,['interior.clus','district.clus','terrain.clus']);
const surfaces={};
for(const [name,expected] of [['interior',rich.native_glb_triangles],['district',19016],['terrain',159901]]){
  const b=bytes('scene/'+name+'.clus'),u=i=>b.readUInt32LE(4*i);
  assert.equal(b.toString('ascii',0,4),'CLUS');assert.equal(u(1),3);assert.equal(u(13),expected);
  let finest=0;for(let i=0;i<u(5);i++){const at=u(4)+20*i;if(((u(at+14)>>>16)&31)===0)finest+=(u(at+12)&127)+1;}
  assert.equal(finest,expected);assert.equal(receipt[name].given,expected);assert.equal(receipt[name].triangles,finest);
  surfaces[name]={u,count:u(5),hash:sha('scene/'+name+'.clus')};
}
assert.equal(scene.views.length,16);
for(const [name,expected] of Object.entries(manifest.hashes)){
  const b=bytes('source/'+name);assert.equal(b.length,expected.bytes);assert.equal(sha('source/'+name),expected.sha256);
}
// A material must be uniquely sourced from one functional class to count as
// visual evidence; ambiguous/shared slots cannot certify any rich object.
const glb=bytes('parcel/place.glb');
assert.equal(glb.toString('ascii',0,4),'glTF');assert.equal(glb.toString('ascii',16,20),'JSON');
const doc=JSON.parse(glb.subarray(20,20+glb.readUInt32LE(12)).toString('utf8'));
const classes=new Map(),doorPrefix=rich.entrance.id.length+':'+rich.entrance.id+'/';
function family(id){
  if(id.startsWith(doorPrefix))return 'entrance';
  for(const tag of ['table','chair','luminaire','storage'])if(id.includes('/f/'+tag+'-'))return tag;
  return 'shell-or-other';
}
for(const n of doc.nodes){
  if(!Number.isInteger(n.mesh))continue;
  const id=n.extras?.placeObject??'';
  for(const prim of doc.meshes[n.mesh].primitives){
    assert.ok(Number.isInteger(prim.material));
    const a=classes.get(prim.material)??new Set();a.add(family(id));classes.set(prim.material,a);
  }
}
const materialOwners=Object.fromEntries([...classes].filter(([,v])=>v.size===1).map(([k,v])=>[k,[...v][0]]));
for(const tag of ['table','chair','luminaire','storage','entrance'])assert.ok(Object.values(materialOwners).includes(tag));
// Native .seen is three little-endian u32 values per pixel. Validate actual
// cluster-local identity and triangle bounds before consulting its material.
function decodeOwner(thing,cluster,triangle){
  if(thing===0xffffffff){assert.equal(cluster,thing);assert.equal(triangle,thing);return {thing:3,owner:'background'};}
  assert.ok(thing<3,'unknown native thing');
  const q=surfaces[['interior','district','terrain'][thing]];assert.ok(cluster<q.count,'unknown native cluster');
  const at=q.u(4)+20*cluster;assert.ok(triangle<=(q.u(at+12)&127),'unknown native triangle');
  return {thing,owner:thing===0?materialOwners[q.u(at+14)&0xffff]??'ambiguous':['interior','district','terrain'][thing]};
}
// CPU decoder oracle on real CLUS records, not invented GPU frame data.
const decoderFamilies=new Set(), interior=surfaces.interior;
for(let k=0;k<interior.count;k++){
  const at=interior.u(4)+20*k,owner=materialOwners[interior.u(at+14)&0xffff];
  if(owner===undefined||decoderFamilies.has(owner))continue;
  const last=interior.u(at+12)&127;
  assert.deepEqual(decodeOwner(0,k,last),{thing:0,owner});decoderFamilies.add(owner);
}
for(const tag of ['table','chair','luminaire','storage','entrance'])assert.ok(decoderFamilies.has(tag));
assert.deepEqual(decodeOwner(1,0,0),{thing:1,owner:'district'});
assert.deepEqual(decodeOwner(2,0,0),{thing:2,owner:'terrain'});
assert.deepEqual(decodeOwner(0xffffffff,0xffffffff,0xffffffff),{thing:3,owner:'background'});
assert.throws(()=>decodeOwner(0xffffffff,0,0xffffffff));
assert.throws(()=>decodeOwner(3,0,0));
assert.throws(()=>decodeOwner(0,interior.count,0));
assert.throws(()=>decodeOwner(0,0,(interior.u(interior.u(4)+12)&127)+1));
const decoder={actualClusterFamilies:[...decoderFamilies].sort(),otherPositiveCases:3,invalidCases:4,scope:'CPU oracle of actual CLUS record identities, not GPU readback'};

// Original broad and close source cameras, plus an exterior camera expressed
// in the same measured plot chart (no geometry removals or camera cutaway).
const dot=(a,b)=>a.reduce((s,x,i)=>s+x*b[i],0), sub=(a,b)=>a.map((v,i)=>v-b[i]), cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const unit=a=>a.map(v=>v/Math.sqrt(dot(a,a)));
const rows=manifest.placement;
const local=p=>[0,1,2].map(i=>dot(rows.slice(i*4,i*4+3),p));
function exterior(){
  const [w,d]=plan.size_mm.map(n=>n*.001),eye=local([w*.57,1.65,-4.5]),aim=local([w*.5,1.4,1.3]);
  const f=unit(sub(aim,eye)),r=unit(cross(f,[0,1,0])),u=cross(r,f),near=.12;
  const focal=scene.height*.5/Math.tan(Math.PI/6),sy=focal/(scene.height*.5),sx=sy/(scene.width/scene.height);
  const clip=[sx*r[0],sy*u[0],0,f[0],sx*r[1],sy*u[1],0,f[1],sx*r[2],sy*u[2],0,f[2],-sx*dot(r,eye),-sy*dot(u,eye),near,-dot(f,eye)];
  const projected=[0,1,2,3].map(i=>clip[i]*aim[0]+clip[i+4]*aim[1]+clip[i+8]*aim[2]+clip[i+12]);
  assert.ok(Math.abs(projected[0])+Math.abs(projected[1])<1e-8&&projected[3]>0);
  return {...scene.views[0],clip,eye,aim,focal,near,fov:60};
}
const cams=[scene.views[0],scene.views[8],exterior()];
const groups=cams.map((v,i)=>({name:['interior-broad','interior-detail','exterior'][i],index:(i+1)*20-1,eye:v.eye}));
const views=cams.flatMap(v=>Array.from({length:20},(_,i)=>({...v,steady:true,bounced:true,reflections:true,shadow:true,whole:true,calm:i===19})));
const enriched={...scene,views};
if(mode==='prepare'){
  write('scene/scene-rich-native.json',enriched);
  write('scene/visual-owner-source.json',{materialOwners,groups,decoder,sourceGLB:sha('parcel/place.glb'),sourceCLUS:surfaces.interior.hash});
  console.log({groups,sourceGLB:sha('parcel/place.glb'),sourceCLUS:surfaces.interior.hash,materialOwnerCount:Object.keys(materialOwners).length});
}else{
  assert.deepEqual(read('scene/scene-rich-native.json'),enriched);
  assert.deepEqual(read('scene/visual-owner-source.json'),{materialOwners,groups,decoder,sourceGLB:sha('parcel/place.glb'),sourceCLUS:surfaces.interior.hash});
  const report=read('scene/rich-seen/told.json');
  assert.match(report.name,/Apple.*Metal/i);assert.doesNotMatch(report.name,/software|swiftshader|llvmpipe/i);
  assert.equal(report.views.length,60);
  const n=scene.width*scene.height, aggregate={}, proofs=[];
  for(const group of groups){
    const i=group.index,last=report.views[i], rgba=bytes('scene/rich-seen/'+i+'.rgba'), seen=bytes('scene/rich-seen/'+i+'.seen');
    assert.equal(rgba.length,n*4);assert.equal(seen.length,n*12);
    assert.ok(last&&Array.isArray(last.short)&&last.short.length===0);
    assert.ok(last.pictures[0]>0&&last.pictures.slice(1).every(v=>v===0));
    assert.ok(last.near>0);
    assert.ok(last.visible.reduce((a,b)=>a+b,0)>0&&last.triangles.reduce((a,b)=>a+b,0)>0);
    let min=255,max=0;const uses=[0,0,0,0], owners={};
    for(let p=0;p<n;p++){
      for(let j=0;j<3;j++){min=Math.min(min,rgba[p*4+j]);max=Math.max(max,rgba[p*4+j]);}
      const thing=seen.readUInt32LE(p*12),cluster=seen.readUInt32LE(p*12+4),triangle=seen.readUInt32LE(p*12+8);
      const admitted=decodeOwner(thing,cluster,triangle);uses[admitted.thing]++;
      if(admitted.thing===0){
        const owner=admitted.owner;
        owners[owner]=(owners[owner]??0)+1;aggregate[owner]=(aggregate[owner]??0)+1;
      }
    }
    assert.ok(max-min>=8&&uses[0]>0,'blank or absent source room');
    if(group.name==='interior-broad'||group.name==='exterior')assert.ok(uses[1]>0&&uses[2]>0,'actual source district and terrain not visible');
    if(group.name==='exterior')assert.ok((owners.entrance??0)>0,'actual entrance absent in exterior view');
    proofs.push({group,adapter:report.name,uses,richMaterialPixels:owners,range:[min,max],last});
  }
  assert.ok((aggregate.table??0)>0&&(aggregate.chair??0)>0&&(aggregate.luminaire??0)>0,'actual rich objects absent');
  assert.notEqual(sha('scene/rich-seen/19.rgba'),sha('scene/rich-seen/59.rgba'));
  write('scene/rich-visual-receipt.json',{adapter:report.name,proofs,aggregate,sourceGLB:sha('parcel/place.glb'),sourceCLUS:surfaces.interior.hash});
  console.log({adapter:report.name,proofs:proofs.map(({group,uses,richMaterialPixels})=>({group,uses,richMaterialPixels})),aggregate});
}
