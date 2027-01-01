// Verify the actual adjacent native atelier controls, not synthetic images.
// Usage: node atelier-variants-verify.mjs <atelier-proof-dir> [--sources-only]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
const [root,mode,...extra]=process.argv.slice(2);
assert(root&&!extra.length&&(!mode||mode==='--sources-only'));
const read=p=>fs.readFileSync(path.join(root,p)), json=p=>JSON.parse(read(p));
const SHA=b=>createHash('sha256').update(b).digest('hex');
const sources=new Map();
for(const line of read('source.sha256').toString('utf8').trimEnd().split('\n')){
  const m=/^([a-f0-9]{64})  ((?:assets|cooked)\/[a-zA-Z0-9._-]+)$/.exec(line);
  assert(m,'invalid source manifest row');assert(!sources.has(m[2]));
  assert.equal(SHA(read(m[2])),m[1],m[2]);sources.set(m[2],m[1]);
}
const source=n=>{const p='cooked/'+n;assert(sources.has(p),'missing source '+p);return json(p);};
const sky={mode:'gradient',zenith:[.45,.52,.62],horizon:[.24,.28,.34],ground:[.09,.10,.12]}, beamGain=.003857984785746947;
const exterior=source('atelier-courtyard-source-receipt.json'), baseRec=source('atelier-source-receipt.json');
assert.equal(exterior.kind,'native-atelier-exterior-geometry-control');
assert.equal(exterior.picture_offset,baseRec.room_picture_count);
assert(Number.isSafeInteger(exterior.exterior_picture_count)&&exterior.exterior_picture_count>0);
assert.deepEqual(exterior.views,['scene-room-C-exterior.json','scene-detail-C-exterior.json']);
assert(exterior.actual_barrel_parts.length===2);
const clus=read('cooked/atelier-courtyard-exterior.clus'), u=k=>clus.readUInt32LE(4*k);
assert.equal(clus.toString('ascii',0,4),'CLUS');assert.equal(u(1),3);assert(u(4)+20*u(5)<=clus.length/4);
const groups={};let finest=0;
for(let n=0;n<u(5);n++){const at=u(4)+20*n,tag=u(at+14);if(((tag>>>16)&31)!==0)continue;const count=(u(at+12)&127)+1,slot=tag&65535;finest+=count;groups[slot]=(groups[slot]??0)+count;}
assert.equal(u(13),finest);assert.equal(finest,exterior.source_triangles);assert(finest>0);assert.deepEqual(groups,exterior.finest);
assert(sources.has('cooked/atelier-courtyard-exterior.clus'));
assert(sources.has('cooked/atelier-courtyard-exterior.glb'));
assert(sources.has('cooked/atelier-courtyard.pics'));
const scenes=new Map();
function inspectViews(doc){
  assert.deepEqual([doc.width,doc.height],[1280,720]);assert.equal(doc.views.length,48);
  for(const v of doc.views){assert(v.steady&&v.bounced&&v.whole&&v.fine&&v.shadow&&v.reflections);assert(!v.calm&&!v.cut);assert.deepEqual(v,doc.views[0]);}
}
for(const camera of ['room','detail']){
  const name='scene-'+camera, base=source(name+'.json'), a=source(name+'-A-sky.json'), b=source(name+'-B-balanced.json'), c=source(name+'-C-exterior.json');
  inspectViews(base);inspectViews(a);inspectViews(b);inspectViews(c);
  assert.equal(base.files.length,5);assert.equal(base.things.length,5);assert.equal(base.lamps.length,2);
  const aExpected=structuredClone(base);aExpected.light.environment.sky=sky;assert.deepEqual(a,aExpected,'A must change only visible sky');
  const bExpected=structuredClone(a);for(const l of bExpected.lamps)l.intensity*=beamGain;assert.deepEqual(b,bExpected,'B must change only beam intensity');
  const cExpected=structuredClone(b);
  cExpected.files.push('atelier-courtyard-exterior.clus');cExpected.pictures='atelier-courtyard.pics';
  const extraMatters=c.matters.slice(b.matters.length);
  assert(extraMatters.length>0&&Object.keys(groups).every(k=>Number(k)<extraMatters.length));
  for(const m of extraMatters)if(m.picture!==undefined&&m.picture!==null){
    assert(Number.isSafeInteger(m.picture)&&m.picture>=exterior.picture_offset&&m.picture<exterior.picture_offset+exterior.exterior_picture_count);
  }
  cExpected.matters.push(...extraMatters);
  cExpected.things.push({surface:b.files.length,rows:[1,0,0,0,0,1,0,0,0,0,1,0],matter:b.matters.length});
  assert.deepEqual(c,cExpected,'C must append only genuine exterior geometry and its materials/atlas');
  for(const [suffix,doc] of [['',base],['-A-sky',a],['-B-balanced',b],['-C-exterior',c]])scenes.set(camera+suffix,doc);
}
const sourceReceipt={kind:'native-atelier-adjacent-source-controls-v1',sceneSHA256:Object.fromEntries([...scenes].map(([n])=>[n,sources.get('cooked/scene-'+n+'.json')])),exterior:{sourceTriangles:finest,groups,glbSHA256:sources.get('cooked/atelier-courtyard-exterior.glb'),clusSHA256:SHA(clus),picsSHA256:sources.get('cooked/atelier-courtyard.pics'),pictureOffset:exterior.picture_offset,pictureCount:exterior.exterior_picture_count},beamGain,scope:'Relative sky only A; beam intensity only B; appended native exterior only C. No claim measured weather/lux.'};
if(mode){console.log(JSON.stringify(sourceReceipt,null,2));process.exit(0);}
const positive=a=>Array.isArray(a)&&a.length===2&&a.every(n=>Number.isSafeInteger(n)&&n>=0)&&a[0]+a[1]>0;
const width=1280,height=720,n=width*height;
const tableROIs={room:[[490,390,590,500],[640,420,740,520]],detail:[[290,330,490,560],[765,365,925,560]]};
const roi=(i,camera)=>{const x=i%width,y=Math.floor(i/width);return tableROIs[camera].some(([x0,y0,x1,y1])=>x>=x0&&x<x1&&y>=y0&&y<y1);};
function stats(frame,select){let count=0,nearBlack=0,whiteAll=0,clippedAny=0,sum=0;for(let i=0;i<n;i++)if(select(i)){const at=i*4,[r,g,b]=frame.subarray(at,at+3);count++;nearBlack+=Math.max(r,g,b)<=20;whiteAll+=Math.min(r,g,b)>=254;clippedAny+=Math.max(r,g,b)===255;sum+=.2126*r+.7152*g+.0722*b;}return{count,nearBlack,whiteAll,clippedAny,meanY:count?sum/count:null};}
function delta(a,b){let sum=0,changed=0,max=0;for(let i=0;i<n;i++){let p=0;for(let c=0;c<3;c++){let d=Math.abs(a[i*4+c]-b[i*4+c]);sum+=d;p=Math.max(p,d);}changed+=p>0;max=Math.max(max,p);}return{meanAbsChannel:sum/(3*n),changed,maxChannel:max};}
const outputs={},frames=new Map(), baselineOwner=new Map();
for(const name of ['room','detail','room-A-sky','room-B-balanced','room-C-exterior','detail-C-exterior']){
  const scene=scenes.get(name),camera=name.startsWith('detail')?'detail':'room',dir='seen-'+name;
  const report=json(dir+'/told.json');assert(/Apple.*Metal/i.test(report.name)&&!/software|swiftshader|llvmpipe/i.test(report.name),'actual Metal required');
  assert.equal(report.views.length,48);const last=report.views[47];assert.deepEqual(last.short,[]);assert(positive(last.visible)&&positive(last.triangles));
  assert(Array.isArray(last.pictures)&&last.pictures.length===3&&last.pictures[0]>0&&last.pictures[1]===0&&last.pictures[2]===0);
  const history=[15,31,47].map(k=>read(dir+'/'+k+'.rgba'));for(const f of history)assert.equal(f.length,n*4);
  const f=history[2], seen=read(dir+'/47.seen');assert.equal(seen.length,12*n);const owners={},ids=new Uint32Array(n);
  let min=255,max=0;for(let i=0;i<n;i++){
    const owner=seen.readUInt32LE(i*12);ids[i]=owner;if(owner!==0xffffffff)assert(owner<scene.things.length);
    owners[owner]=(owners[owner]??0)+1;for(let c=0;c<3;c++){min=Math.min(min,f[i*4+c]);max=Math.max(max,f[i*4+c]);}
  }
  assert(max-min>=8&&owners[0]>0,'blank/unowned native frame');
  if(camera==='detail')for(let k=1;k<=4;k++)assert(owners[k]>0,'detail specimen not visible '+k);
  if(name.endsWith('-C-exterior'))assert(owners[5]>0,'actual native exterior never visible');
  if(name===camera)baselineOwner.set(camera,ids);
  const original=baselineOwner.get(camera);
  outputs[name]={adapter:report.name,range:[min,max],owners,last,rgbaSHA256:[15,31,47].map((k,j)=>[k,SHA(history[j])]),seenSHA256:SHA(seen),
    history:{phase15to31:delta(history[0],history[1]),phase31to47:delta(history[1],history[2])},
    all:stats(f,()=>true),background:stats(f,i=>ids[i]===0xffffffff),baselineWindowROI:stats(f,i=>original[i]===0xffffffff),table:stats(f,i=>ids[i]!==0xffffffff&&roi(i,camera)),
    nativeExteriorInBaselineWindow:ids.reduce((sum,id,i)=>sum+(id===5&&original[i]===0xffffffff),0)};
  if(name.endsWith('-C-exterior'))assert(outputs[name].nativeExteriorInBaselineWindow>0,'exterior must be visible through actual former background');
  frames.set(name,f);
}
const comparisons=[['room','room-A-sky'],['room-A-sky','room-B-balanced'],['room-B-balanced','room-C-exterior'],['detail','detail-C-exterior']].map(([a,b])=>({from:a,to:b,...delta(frames.get(a),frames.get(b))}));
for(const c of comparisons)assert(c.changed>0,'identical variant output '+c.to);
console.log(JSON.stringify({...sourceReceipt,kind:'native-atelier-adjacent-capture-qualification-v1',outputs,comparisons,tableROIs,limitations:'Actual native RGB PBR output, not spectral whole room nor calibrated physical reference. Pixel metrics are display RGB; inspect selected native captures for photorealism.'},null,2));
