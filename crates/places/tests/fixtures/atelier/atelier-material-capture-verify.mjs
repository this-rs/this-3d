// Final actual C-material render admission against same-source C.
// Usage: node atelier-material-capture-verify.mjs BASE NEW
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
const [base,next,...extra]=process.argv.slice(2);assert(base&&next&&base!==next&&!extra.length);
const read=(r,n)=>fs.readFileSync(path.join(r,n)),json=(r,n)=>JSON.parse(read(r,n));
const sha=b=>createHash('sha256').update(b).digest('hex');
const dims=[1280,720],pixels=dims[0]*dims[1];
const scenes=[base,next].map(r=>json(r,'cooked/scene-room-C-exterior.json'));
assert.deepEqual(scenes.map(s=>[s.width,s.height]),[dims,dims]);assert.deepEqual(scenes.map(s=>s.views.length),[48,48]);
assert.deepEqual(scenes[0].views,scenes[1].views);assert.deepEqual(scenes[0].light,scenes[1].light);assert.deepEqual(scenes[0].lamps,scenes[1].lamps);assert.deepEqual(scenes[0].rooms,scenes[1].rooms);assert.deepEqual(scenes[1].rooms,{leaves:1024,near:8192});
const preflight=json(next,'material-source-receipt.json');assert.equal(preflight.kind,'atlas-profile-source-only-preflight');assert.equal(preflight.virtualSource.pages,2268);assert.equal(preflight.virtualSource.rgbBytes,234*1024*1024);
const dirs=['seen-room-C-exterior','seen-room-C-material'];
function capture(root,dir,scene){
  const report=json(root,dir+'/told.json');assert(/Apple.*Metal/i.test(report.name)&&!/software|swiftshader|llvmpipe/i.test(report.name),'real Metal required');assert.equal(report.views.length,48);
  const last=report.views[47];assert.deepEqual(last.short,[]);assert.equal(last.waiting,0);assert(last.pictures[0]>0);assert.deepEqual(last.pictures.slice(1),[0,0]);assert(last.visible[0]+last.visible[1]>0);assert(last.triangles[0]+last.triangles[1]>0);
  assert(last.pictures[0]<=scene.rooms.leaves,'resident page budget');
  const rgba=read(root,dir+'/47.rgba'), seen=read(root,dir+'/47.seen'), depth=read(root,dir+'/47.depth.bin');
  assert.equal(rgba.length,pixels*4);assert.equal(seen.length,pixels*12);assert.equal(depth.length,pixels*4);
  const rec=last.photometry;assert.equal(rec.kind,'native-photograph-readback-v1');assert.equal(rec.sceneSHA256,sha(read(root,'cooked/scene-room-C-exterior.json')));
  assert.equal(rec.parts.depth.sha256,sha(depth));assert.deepEqual(rec.parts.depth.layout,{format:'depth32float-le',width:dims[0],height:dims[1]});
  const owned=new Uint32Array(pixels),counts={};for(let k=0;k<pixels;k++){const id=seen.readUInt32LE(12*k);assert(id===0xffffffff||id<scene.things.length);owned[k]=id;counts[id]=(counts[id]??0)+1;assert(Number.isFinite(depth.readFloatLE(4*k)));}
  assert(counts[0]>0&&counts[5]>0);
  let min=255,max=0;for(let i=0;i<rgba.length;i+=4)for(let c=0;c<3;c++){min=Math.min(min,rgba[i+c]);max=Math.max(max,rgba[i+c]);}assert(max-min>=8);
  const receipts={adapter:report.name,counts,last,depthSHA256:sha(depth),seenSHA256:sha(seen),rgbaSHA256:sha(rgba),range:[min,max]};
  return{owned,depth,rgba,receipts};
}
const a=capture(base,dirs[0],scenes[0]),b=capture(next,dirs[1],scenes[1]);
let ownerChanges=0,depthBitChanges=0,maxDepthDifference=0,changedPixels=0,sum=0;
for(let i=0;i<pixels;i++){ownerChanges+=a.owned[i]!==b.owned[i];depthBitChanges+=a.depth.readUInt32LE(4*i)!==b.depth.readUInt32LE(4*i);maxDepthDifference=Math.max(maxDepthDifference,Math.abs(a.depth.readFloatLE(4*i)-b.depth.readFloatLE(4*i)));let changed=false;for(let c=0;c<3;c++){const d=Math.abs(a.rgba[i*4+c]-b.rgba[i*4+c]);sum+=d;changed||=d>0;}changedPixels+=changed;}
const result={kind:'actual-native-material-C-match',baseline:a.receipts,candidate:b.receipts,ownerChanges,depthBitChanges,maxDepthDifference,changedPixels,meanAbsDisplayChannel:sum/(pixels*3),scope:'Same native source and lighting. Depth/owner changes rejected; display differences are not automatic aesthetic improvement.'};
console.log(JSON.stringify(result,null,2));
assert.equal(ownerChanges,0,'true source thing coverage changed');
assert.equal(depthBitChanges,0,'native depth changed: inspect, do not claim matched geometry');
assert(changedPixels>0,'material control has no display effect');
