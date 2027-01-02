// Final matched real native render admission after source/CLUS/aperture gates.
// A true face displacement may change a stone's depth, unlike a material-only control.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
const [base,next,...extra]=process.argv.slice(2);assert(base&&next&&base!==next&&!extra.length);
const read=(r,n)=>fs.readFileSync(path.join(r,n)),json=(r,n)=>JSON.parse(read(r,n));
const sha=b=>createHash('sha256').update(b).digest('hex');
const scenePath='cooked/scene-room-C-exterior.json';
const scene=json(base,scenePath);assert.deepEqual(scene,json(next,scenePath));
assert.deepEqual([scene.width,scene.height,scene.views.length],[1280,720,48]);assert.deepEqual(scene.rooms,{leaves:1024,near:8192});
assert.equal(scene.light.environment.toneMapping,'photograph','separate from HDR-range experiment');
const receipt=json(next,'masonry-source-reception.json');
assert.equal(receipt.kind,'masonry-real-native-source-and-CLUS0-reception');assert(receipt.added>0&&receipt.added<=16384);
const supplemental=json(next,'masonry-source-supplement.json');assert.equal(supplemental.kind,'masonry-native-reception-supplement');assert.equal(supplemental.self,false);assert.equal(supplemental.output.length,2);
for(const rep of receipt.reports){
 assert.equal(sha(read(base,'cooked/'+rep.g)),rep.oldSourceSHA);assert.equal(sha(read(next,'cooked/'+rep.g)),rep.newSourceSHA);
 assert.equal(sha(read(base,'cooked/'+rep.c)),rep.oldCookSHA);assert.equal(sha(read(next,'cooked/'+rep.c)),rep.newCookSHA);
}
const materials=(root,name)=>{
 const data=read(root,'cooked/'+name);assert.equal(data.toString('ascii',0,4),'glTF');
 const doc=JSON.parse(data.toString('utf8',20,20+data.readUInt32LE(12)));
 return new Set(doc.materials.flatMap((m,i)=>m.extras?.surface==='cut stone'?[i]:[]));
};
const clips=root=>new Map([0,5].map(i=>{
 const name=scene.files[scene.things[i].surface],b=read(root,'cooked/'+name),slots=materials(root,name.replace('.clus','.glb'));
 assert.equal(b.readUInt32LE(0),0x53554c43);assert.equal(b.readUInt32LE(4),3);
 const u=k=>b.readUInt32LE(k*4);
 const count=u(5),start=u(4);
 return [i,{stone(cluster,tri){assert(cluster<count);assert(tri<=(u(start+20*cluster+12)&127));return slots.has(u(start+20*cluster+14)&65535);}}];
}));
const n=1280*720;
function capture(root,dir){
 const t=json(root,dir+'/told.json');assert(/Apple.*Metal/i.test(t.name)&&!/software|swiftshader|llvmpipe/i.test(t.name));assert.equal(t.views.length,48);
 const last=t.views[47];assert.deepEqual(last.short,[]);assert.equal(last.waiting,0);assert.deepEqual(last.pictures.slice(1),[0,0]);assert(last.pictures[0]>0&&last.pictures[0]<=1024);
 const p=last.photometry;assert.equal(p.kind,'native-photograph-readback-v1');assert.equal(p.sceneSHA256,sha(read(root,scenePath)));
 const depth=read(root,dir+'/47.depth.bin'),seen=read(root,dir+'/47.seen'),rgba=read(root,dir+'/47.rgba');
 assert.equal(sha(depth),p.parts.depth.sha256);assert.deepEqual(p.parts.depth.layout,{format:'depth32float-le',width:1280,height:720});
 assert.equal(depth.length,n*4);assert.equal(seen.length,n*12);assert.equal(rgba.length,n*4);
 const m=clips(root);
 function pixel(i){
  const id=seen.readUInt32LE(12*i),cluster=seen.readUInt32LE(12*i+4),tri=seen.readUInt32LE(12*i+8);
  assert(id===0xffffffff||id<scene.things.length);const d=depth.readFloatLE(4*i);
  assert(Number.isFinite(d));
  return {id,stone:m.get(id)?.stone(cluster,tri)??false,d,bits:depth.readUInt32LE(4*i)};
 }
 return{adapter:t.name,depth,seen,rgba,pixel,last};
}
const a=capture(base,'seen-room-C-material'),b=capture(next,'seen-room-C-masonry');
assert.equal(a.adapter,b.adapter);
let changedPixels=0,depthBitChanges=0,stoneDepthChanges=0,nonStoneDepthChanges=0,ownerChanges=0,nonStoneOwnerChanges=0,maxRawDepthDifference=0;
for(let i=0;i<n;i++){
 const x=a.pixel(i),y=b.pixel(i),stone=x.stone||y.stone;
 if(x.bits!==y.bits){depthBitChanges++;if(stone)stoneDepthChanges++;else nonStoneDepthChanges++;maxRawDepthDifference=Math.max(maxRawDepthDifference,Math.abs(x.d-y.d));}
 if(x.id!==y.id){ownerChanges++;if(!stone)nonStoneOwnerChanges++;}
 if([0,1,2].some(k=>a.rgba[4*i+k]!==b.rgba[4*i+k]))changedPixels++;
}
const out={kind:'actual-native-masonry-relief-match',adapter:a.adapter,sourceReceiptSHA:sha(read(next,'masonry-source-reception.json')),supplementSHA:sha(read(next,'masonry-source-supplement.json')),baseDepthSHA:sha(a.depth),candidateDepthSHA:sha(b.depth),baseSeenSHA:sha(a.seen),candidateSeenSHA:sha(b.seen),baseRGBA:sha(a.rgba),candidateRGBA:sha(b.rgba),changedPixels,depthBitChanges,stoneDepthChanges,nonStoneDepthChanges,ownerChanges,nonStoneOwnerChanges,maxRawDepthDifference,scope:'Depth bit differences on visible stone are evidence of actual geometry change, not millimetre displacement inferred from screen depth. Nonstone depth and owner changes refused.'};
console.log(JSON.stringify(out,null,2));
assert.equal(nonStoneDepthChanges,0,'unrelated depth changed');assert.equal(nonStoneOwnerChanges,0,'unrelated owner changed');
assert(stoneDepthChanges>0&&changedPixels>0,'candidate did not visibly change actual stone geometry');
