// Static GI V2 source preparation and independent native readback verification.
// This is a receipt gate, not a renderer or a photorealism score.
// node web/test/nadir-static-v2.mjs prepare <scene-dir>
// node web/test/nadir-static-v2.mjs verify <scene-dir> broad|close <native-output>
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
const [mode, dir, label, output]=process.argv.slice(2);
assert.ok(mode==='prepare'||mode==='verify'||mode==='baseline');assert.ok(dir);
const bytes=(name,root=dir)=>fs.readFileSync(path.join(root,name));
const json=(name,root=dir)=>JSON.parse(bytes(name,root));
const sha=b=>createHash('sha256').update(b).digest('hex');
const original=bytes('scene.json'),source=JSON.parse(original),receipt=json('receipt.json');
assert.deepEqual(source.files,['interior.clus','district.clus','terrain.clus']);
assert.deepEqual(source.pictures,['interior.pics','district.pics']);
assert.equal(source.things.length,3);assert.equal(source.views.length,16);
assert.ok(source.things.every(x=>x.before==null&&x.bones==null));
const assets=[...source.files,...source.pictures].map(name=>{
 const data=bytes(name),r={name,bytes:data.length,sha256:sha(data)};
 if(name.endsWith('.clus')){
  const kind=name.slice(0,-5),u=i=>data.readUInt32LE(4*i);
  assert.equal(data.toString('ascii',0,4),'CLUS');assert.equal(u(1),3);
  const count=u(5);let finest=0;
  for(let i=0;i<count;i++){const at=u(4)+20*i;if(((u(at+14)>>>16)&31)===0)finest+=(u(at+12)&127)+1;}
  assert.equal(finest,u(13));assert.equal(finest,receipt[kind].triangles);assert.equal(finest,receipt[kind].given);
  r.triangles=finest;r.clusters=count;
 }
 return r;
});
function expectedScene(which){
 const index=which==='broad'?0:8;
 assert.ok(which==='broad'||which==='close');
 const view={...source.views[index],steady:false,reflections:false};
 assert.equal(view.whole,true);assert.equal(view.bounced,true);assert.ok(view.cut!==true);
 assert.equal(view.shadow,source.views[index].shadow);
 assert.ok(view.before==null&&(!view.bones||view.bones.length===0));
 const s={...source,views:[view]};
 const data=Buffer.from(JSON.stringify(s)),name='scene-static-v2-'+which+'.json';
 const h=createHash('sha256').update(Buffer.from('this-3d static GI v2 exact scene receipt\0'));
 const add=(kind,name,data)=>{for(const p of [Buffer.from(kind),Buffer.from(name),data]){
  const n=Buffer.alloc(8);n.writeBigUInt64LE(BigInt(p.length));h.update(n).update(p);
 }};
 add('scene','scene.json',data);
 for(const p of s.files)add('clusters',p,bytes(p));
 for(const p of s.pictures)add('pictures',p,bytes(p));
 const digest=h.digest();
 return {data,name,entry:{sourceView:index,sceneSHA256:sha(data),sceneReceiptSHA256:digest.toString('hex'),
  snapshotReceiptWordsLE:Array.from({length:8},(_,i)=>digest.readUInt32LE(4*i)),
  eye:view.eye,aim:view.aim,clip:view.clip,changed:{steady:[source.views[index].steady,false],reflections:[source.views[index].reflections,false]}}};
}
const scenes=['broad','close'].map(expectedScene);
const manifest={sourceSceneSHA256:sha(original),sourceReceiptSHA256:sha(bytes('receipt.json')),assets,
 views:Object.fromEntries(scenes.map(({name,entry})=>[name,entry]))};
if(mode==='prepare'){
 for(const {data,name} of scenes)fs.writeFileSync(path.join(dir,name),data);
 fs.writeFileSync(path.join(dir,'static-v2-scene-manifest.json'),JSON.stringify(manifest,null,2));
 console.log(manifest);
}else if(mode==='baseline'){
 assert.ok(output);const {data,name,entry}=expectedScene(label);assert.deepEqual(bytes(name),data);
 const report=json('0.gi-v2.json',output);assert.equal(report.status,'complete');assert.equal(report.sceneReceipt.sha256,entry.sceneReceiptSHA256);
 const frames=report.warmupFrames+report.sampleFrames+report.drainFrames;assert.ok(Number.isSafeInteger(frames)&&frames>0);
 const fixed=JSON.parse(data),baseline={...fixed,views:Array.from({length:frames},()=>fixed.views[0])};
 const filename='scene-legacy-matched-'+label+'.json';fs.writeFileSync(path.join(dir,filename),JSON.stringify(baseline));
 console.log({filename,frames,lastIndex:frames-1,sourceView:entry.sourceView,scope:'same scene, fixed camera, reflections off, matched submitted frame count; unlike V2, legacy GI is not reset after warmup'});
}else{
 assert.ok(output);
 const {data,name,entry}=expectedScene(label);
 assert.deepEqual(bytes(name),data);assert.deepEqual(json('static-v2-scene-manifest.json'),manifest);
 const told=json('told.json',output),report=json('0.gi-v2.json',output);
 assert.match(told.name,/Apple.*Metal/i);assert.doesNotMatch(told.name,/software|swiftshader|llvmpipe/i);
 assert.ok(told.adapter?.backend==='Metal'&&told.adapter.deviceType!=='Cpu');
 assert.equal(report.status,'complete');assert.equal(report.sceneReceipt.sha256,entry.sceneReceiptSHA256);
 assert.deepEqual(report.sceneReceipt.wordsLE,entry.snapshotReceiptWordsLE);
 assert.deepEqual(report.sceneReceipt.files.slice(1).map(({name,size,sha256})=>({name,bytes:size,sha256})),assets.map(({name,bytes,sha256})=>({name,bytes,sha256})));
 assert.equal(report.sceneReceipt.files[0].sha256,entry.sceneSHA256);
 assert.equal(report.adapter.backend,'Metal');assert.equal(told.views.length,1);
 assert.ok(told.views[0].short.length===0&&told.views[0].waiting===0&&told.views[0].pictures.slice(1).every(v=>v===0));
 assert.ok(told.views[0].staticGiV2.ledger.pending===0&&told.views[0].staticGiV2.ledger.violations===0);
 const start=report.checkpoints.find(x=>x.phase==='before-drain').ledger;
 const finish=report.checkpoints.at(-1);assert.equal(finish.phase,'complete');const end=finish.ledger;
 assert.equal(end.epoch,start.epoch);assert.deepEqual(end.grid,start.grid);assert.equal(end.tileSide,start.tileSide);
 assert.equal(end.pending,0);assert.equal(end.violations,0);assert.equal(end.admitted,end.committed);
 const before=bytes('0.gi-v2-before-drain.bin',output),after=bytes('0.gi-v2-ledger.bin',output);
 assert.equal(sha(before),start.tailSHA256);assert.equal(sha(after),end.tailSHA256);
 const CAP=65536,H=16,L=H,S=L+CAP*16,I=S+CAP*32,END=I+CAP*4;
 assert.equal(before.length,END*4);assert.equal(after.length,END*4);
 const word=(b,k)=>b.readUInt32LE(4*k),f=(b,k)=>b.readFloatLE(4*k);
 for(const b of [before,after]){
  assert.deepEqual([0,1,2,3].map(i=>word(b,i)),[0x444c4947,2,32,CAP]);
  assert.equal(word(b,4),end.epoch);assert.deepEqual([5,6,7].map(i=>word(b,i)),[0,0,0]);
  assert.deepEqual(Array.from({length:8},(_,i)=>word(b,8+i)),entry.snapshotReceiptWordsLE);
 }
 const n=source.width*source.height,rgba=bytes('0.rgba',output),seen=bytes('0.seen',output);
 assert.equal(rgba.length,n*4);assert.equal(seen.length,n*12);
 const clus=source.files.map(name=>bytes(name));
 function seenID(pixel){
  const at=pixel*12;return [0,1,2].map(i=>seen.readUInt32LE(at+4*i));
 }
 const counts=[0,0,0,0];
 for(let p=0;p<n;p++){
  const [thing,cluster,triangle]=seenID(p);
  if(thing===0xffffffff){assert.equal(cluster,thing);assert.equal(triangle,thing);counts[3]++;continue;}
  assert.ok(thing<3);const u=i=>clus[thing].readUInt32LE(4*i);
  assert.ok(cluster<u(5));assert.ok(triangle<=(u(u(4)+20*cluster+12)&127));counts[thing]++;
 }
 assert.ok(counts[0]>0);if(label==='broad')assert.ok(counts[1]>0&&counts[2]>0,'source district/terrain not visible');
 const [width,height]=end.grid;assert.ok(width*height<=CAP&&end.tileSide>0);
 let admitted=0,committed=0,visible=0,primaryReserved=0,beforeN=0,beforeM=0;
 const zero=(b,at,count)=>Array.from({length:count},(_,i)=>word(b,at+i)).every(x=>x===0);
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){
  const tile=y*width+x,l=L+16*tile,s=S+32*tile,id=I+4*tile;
  const px=Math.min(x*end.tileSide+Math.floor(end.tileSide/2),source.width-1);
  const py=Math.min(y*end.tileSide+Math.floor(end.tileSide/2),source.height-1);
  const identity=seenID(py*source.width+px),on=identity[0]!==0xffffffff;
  const bn=word(before,l+3),bm=word(before,l+11),bs=word(before,s+3);
  const an=word(after,l+3),am=word(after,l+11);
  assert.ok(bn>=bm&&bn-bm<=1);
  if(bs===0){assert.equal(bn,bm);assert.ok(zero(before,s,32));}
  else if([4,5,6].includes(bs)){assert.equal(bn,bm);assert.deepEqual([word(before,s),word(before,s+1),word(before,s+2)],[end.epoch,bn,tile]);primaryReserved++;}
  else if([1,2,7].includes(bs)){assert.equal(bn,bm+1);assert.deepEqual([word(before,s),word(before,s+1),word(before,s+2)],[end.epoch,bm,tile]);}
  else assert.fail('unexpected/fault slot before drain '+tile);
  assert.equal(an,bn+Number([4,5,6].includes(bs)));assert.equal(an,am);assert.ok(zero(after,s,32));
  if(on){
   if(bn>0||bs!==0){assert.equal(word(before,l+15),2);assert.equal(word(before,l+7),end.epoch);assert.deepEqual([0,1,2].map(k=>word(before,id+k)),identity);}
   visible++;assert.ok(an>0);assert.equal(word(after,l+15),2);assert.equal(word(after,l+7),end.epoch);
   assert.deepEqual([0,1,2].map(k=>word(after,id+k)),identity);
  }else{
   assert.equal(an,0);assert.ok(zero(after,l,16)&&zero(after,id,4)&&zero(before,l,16)&&zero(before,s,32)&&zero(before,id,4));
  }
  for(const k of [0,1,2,8,9,10]){let a=f(after,l+k),b=f(before,l+k);assert.ok(Number.isFinite(a)&&Number.isFinite(b)&&a>=b&&b>=0);}
  admitted+=an;committed+=am;beforeN+=bn;beforeM+=bm;
 }
 for(let tile=width*height;tile<CAP;tile++){
  for(const b of [before,after])assert.ok(zero(b,L+16*tile,16)&&zero(b,S+32*tile,32)&&zero(b,I+4*tile,4));
 }
 assert.equal(admitted,end.admitted);assert.equal(committed,end.committed);
 assert.equal(visible,end.visibleTiles);assert.equal(visible,end.completeVisibleTiles);
 assert.equal(admitted,beforeN+primaryReserved);assert.equal(beforeN,start.admitted);assert.equal(beforeM,start.committed);
 const proof={status:'actual native static GI path admission and completion readback verified; not a photorealism score',
  label,adapter:told.adapter,sourceReceipt:entry.sceneReceiptSHA256,sourceVisiblePixels:counts,visibleTiles:visible,
  admitted,committed,primaryReserved,beforeN,beforeM,drainFrames:report.drainFrames,rgbaSHA256:sha(rgba),seenSHA256:sha(seen),
  beforeLedgerSHA256:sha(before),finalLedgerSHA256:sha(after)};
 fs.writeFileSync(path.join(output,'static-v2-native-proof.json'),JSON.stringify(proof,null,2));
 console.log(proof);
}
