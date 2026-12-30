// Source-only admission and actual native matched photometry.
// The candidate is the same explicit C-material scene, with only tone code 7.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
const [mode,root,...extra]=process.argv.slice(2);
assert(['--prepare','--verify'].includes(mode)&&root&&!extra.length);
const read=n=>fs.readFileSync(path.join(root,n)),json=n=>JSON.parse(read(n));
const sha=b=>createHash('sha256').update(b).digest('hex');
const original='cooked/scene-room-C-exterior.json',candidate='cooked/scene-room-C-hdr-range.json';
const before=json(original), after=structuredClone(before);
assert.equal(before.light.environment.toneMapping,'photograph');
assert.deepEqual([before.width,before.height,before.views.length],[1280,720,48]);
assert(before.views.every(v=>v.environment===undefined),'fixture uses only common environment');
assert.deepEqual(before.rooms,{leaves:1024,near:8192});
after.light.environment.toneMapping='photograph-hdr';
if(mode==='--prepare')fs.writeFileSync(path.join(root,candidate),JSON.stringify(after)+'\n',{flag:'wx'});
assert.deepEqual(json(candidate),after,'candidate differs only from one named tone');
const source={baseSHA256:sha(read(original)),candidateSHA256:sha(read(candidate)),files:before.files.map(n=>[n,sha(read('cooked/'+n))]),pictures:sha(read('cooked/'+before.pictures))};
if(mode==='--prepare'){
 console.log(JSON.stringify({kind:'native-hdr-range-source-only',...source},null,2));
}else{
 const admitted=json('hdr-range-source-receipt.json');assert.deepEqual(admitted,{kind:'native-hdr-range-source-only',...source});
 const dirs=['seen-room-C-material','seen-room-C-hdr-range'];
 const n=1280*720, receipts=dirs.map((d,i)=>{
  const t=json(d+'/told.json');assert(/Apple.*Metal/i.test(t.name)&&!/software|swiftshader|llvmpipe/i.test(t.name));
  assert.equal(t.views.length,48);const last=t.views[47];
  assert.deepEqual(last.short,[]);assert.equal(last.waiting,0);assert.deepEqual(last.pictures.slice(1),[0,0]);assert(last.pictures[0]>0&&last.pictures[0]<=1024);
  const sceneSHA256=i?source.candidateSHA256:source.baseSHA256;
  const parts={};
  for(const frame of [15,31,47]){
   const p=t.views[frame].photometry;assert.equal(p.frame,frame);assert.equal(p.sceneSHA256,sceneSHA256);assert.equal(p.kind,'native-photograph-readback-v1');
   for(const kind of frame===47?['eye','view','light','steady','depth']:['eye','view']){
    const row=p.parts[kind],data=read(d+'/'+row.file);assert.equal(data.length,row.bytes);assert.equal(sha(data),row.sha256);
    parts[frame+'.'+kind]=data;
   }
   const v=parts[frame+'.view'];assert.equal(v.length,384);assert.equal(v.readUInt32LE(70*4),6+i);
  }
  const rgba=read(d+'/47.rgba'), seen=read(d+'/47.seen');
  assert.equal(rgba.length,n*4);assert.equal(seen.length,n*12);
  return{adapter:t.name,parts,rgba,seen,last};
 });
 const [a,b]=receipts;assert.equal(a.adapter,b.adapter);
 assert.deepEqual(Object.keys(a.parts),Object.keys(b.parts));
 const equality={};
 for(const k of Object.keys(a.parts)){
  const x=a.parts[k],y=Buffer.from(b.parts[k]);
  if(k.endsWith('.view'))y.writeUInt32LE(6,70*4);
  equality[k]={a:sha(x),b:sha(b.parts[k]),identicalExceptTone:x.equals(y)};
  assert(x.equals(y),'display-only control changed raw input '+k);
 }
 assert(a.seen.equals(b.seen),'display-only control changed exact source visibility');
 let change=0,sum=0;
 for(let i=0;i<n;i++){let different=false;for(let c=0;c<3;c++){const d=Math.abs(a.rgba[4*i+c]-b.rgba[4*i+c]);sum+=d;different||=d>0;}change+=different;}
 assert(change>0,'extended domain had no actual display difference');
 console.log(JSON.stringify({kind:'actual-native-hdr-range-isolated-display',...source,adapter:a.adapter,equality,seenSHA256:sha(a.seen),baseRGBA:sha(a.rgba),candidateRGBA:sha(b.rgba),changedPixels:change,meanAbsDisplayChannel:sum/(n*3),scope:'Native actual same exact physical buffers; only display tone differs. Aesthetic inspection required.'},null,2));
}
