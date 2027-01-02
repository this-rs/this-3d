// Verify actual native RGB PBR output for the new atelier. No synthetic image generation.
// Usage: node atelier-capture-verify.mjs <cooked-dir> <room-capture> <detail-capture>
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
const [cooked,room,detail,...extra]=process.argv.slice(2);
assert(cooked&&room&&detail&&!extra.length);
const read=p=>fs.readFileSync(p), json=p=>JSON.parse(read(p));
const SHA=b=>createHash('sha256').update(b).digest('hex');
const rec=json(path.join(cooked,'atelier-source-receipt.json'));
const scenes=['scene-room.json','scene-detail.json'].map(n=>json(path.join(cooked,n)));
for(const k of ['files','pictures','things','matters','width','height','rooms','light']) assert.deepEqual(scenes[0][k],scenes[1][k],k);
assert.deepEqual([scenes[0].width,scenes[0].height],[1280,720]);
assert.equal(scenes[0].files.length,5);assert.equal(scenes[0].things.length,5);
assert(rec.room_picture_count>0);
assert.equal(rec.samples.length,4);
const wanted=[
 ['heterogeneous-marble',52192,'eeabacb565b162eacec90aec746754d62f5aa429c8377640098343a8405407ec'],
 ['polished-marble',480,'be5b504badd109b98126373a3ef938f5dd016c1496ed29fc2489de66903eb23b'],
 ['limestone',3968,'2e1adcde763bc01550d4b070c482a5ab65ae46d46f3e112de57408047f4f07de'],
 ['fine-wood',81920,'ff4bec21fd59be9464ba847424ee333090cdb5a9c3093027d173739ce1dc834a']
];
const assets = [];
for(let i=0;i<scenes[0].files.length;i++){
  const name=scenes[0].files[i];assert.equal(path.basename(name),name);
  const bytes=read(path.join(cooked,name));assert.equal(bytes.toString('ascii',0,4),'CLUS');
  const u=k=>bytes.readUInt32LE(4*k);assert.equal(u(1),3);
  assert(u(4)+20*u(5)<=bytes.length/4);
  const groups={};let finest=0;
  for(let n=0;n<u(5);n++){
    const at=u(4)+20*n,tag=u(at+14);if(((tag>>>16)&31)!==0)continue;
    const count=(u(at+12)&127)+1,slot=tag&65535;finest+=count;groups[slot]=(groups[slot]??0)+count;
  }
  assert.equal(u(13),finest,name+' no finest faces omitted');
  if(i===0){assert.equal(finest,rec.room_source_triangles);assert.deepEqual(groups,rec.room_finest);}
  else{
    const s=rec.samples[i-1],[id,total,sha]=wanted[i-1];
    assert.equal(s.id,id);assert.equal(s.literal_source_sha,sha);
    assert.equal(s.surface_index,i);assert.equal(s.source_triangles,total);
    assert.equal(finest,total);assert.deepEqual(groups,s.native_finest);
    assert.equal(u(23),1,name+' closed source');
  }
  assets.push({name,sha256:SHA(bytes),finest,groups});
}
const pics=read(path.join(cooked,scenes[0].pictures));assert(pics.length>0);
function positive(a){return Array.isArray(a)&&a.length===2&&a.every(n=>Number.isSafeInteger(n)&&n>=0)&&a[0]+a[1]>0;}
function diff(a,b){
  assert.equal(a.length,b.length);const hist=new Array(256).fill(0);let sum=0;
  for(let i=0;i<a.length;i+=4){let max=0;for(let k=0;k<3;k++){const d=Math.abs(a[i+k]-b[i+k]);max=Math.max(max,d);sum+=d;}hist[max]++;}
  const n=a.length/4;let c=0,p95=0,p99=0;
  for(let k=0;k<256;k++){c+=hist[k];if(c>=.95*n){p95=k;break;}}
  c=0;for(let k=0;k<256;k++){c+=hist[k];if(c>=.99*n){p99=k;break;}}
  return{meanAbsChannel:sum/(3*n),p95MaxChannel:p95,p99MaxChannel:p99,changed:n-hist[0]};
}
const output=[];
for(const [i,base] of [room,detail].entries()){
  const scene=scenes[i],w=scene.width,h=scene.height,report=json(path.join(base,'told.json'));
  assert(/Apple.*Metal/i.test(report.name)&&!/software|swiftshader|llvmpipe/i.test(report.name),'real Metal adapter required');
  assert.equal(scene.views.length,48);assert.equal(report.views.length,48);
  for(const view of scene.views){
    assert(view.steady&&view.bounced&&view.whole&&view.fine&&view.shadow&&view.reflections);
    assert(!view.calm&&!view.cut);assert.deepEqual(view,scene.views[0]);
  }
  const last=report.views[47];
  assert.deepEqual(last.short,[]);assert(positive(last.visible)&&positive(last.triangles));
  assert(Array.isArray(last.pictures)&&last.pictures.length===3&&last.pictures[0]>0&&last.pictures[1]===0&&last.pictures[2]===0,'loaded material pictures');
  const frames=[15,31,47].map(k=>read(path.join(base,k+'.rgba')));
  for(const rgba of frames)assert.equal(rgba.length,w*h*4);
  let min=255,max=0;for(let k=0;k<frames[2].length;k+=4)for(let c=0;c<3;c++){min=Math.min(min,frames[2][k+c]);max=Math.max(max,frames[2][k+c]);}
  assert(max-min>=8,'blank or uniform frame');
  const seen=read(path.join(base,'47.seen'));assert.equal(seen.length,12*w*h);
  const owners={};for(let k=0;k<seen.length;k+=12){const owner=seen.readUInt32LE(k);if(owner!==0xffffffff){assert(owner<scene.things.length);owners[owner]=(owners[owner]??0)+1;}}
  assert(owners[0]>0);
  if(i===1)for(let k=1;k<=4;k++)assert(owners[k]>0,'detail camera specimen not visible: '+k);
  // Same Halton ordinal phases (16-frame period), no extra calm draws.
  // Report convergence, not a physical reference or automatic aesthetic pass.
  const history={phase15to31:diff(frames[0],frames[1]),phase31to47:diff(frames[1],frames[2])};
  output.push({camera:i===0?'room':'detail',adapter:report.name,range:[min,max],owners,history,last,
    rgbaSHA256:[15,31,47].map((k,j)=>[k,SHA(frames[j])]),seenSHA256:SHA(seen)});
}
console.log(JSON.stringify({kind:'native-atelier-photo-capture-qualification-v1',assets,picsSHA256:SHA(pics),output,
  limitations:'Real native RGB PBR only. Captures/coverage and history metric, not calibrated BRDF or photorealism proof. Inspect both raw RGB images; report convergence vs same-phase history, retain original source and test receipts.'},null,2));
