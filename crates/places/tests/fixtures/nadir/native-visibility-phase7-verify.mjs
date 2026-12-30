// Diagnostic only, after the unchanged broad/direct strict native visibility gate.
// Reads the actual existing phase7; does not decide a depth tie from rounded arithmetic.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
const [root,...extra]=process.argv.slice(2);assert(root&&!extra.length);
const read=n=>fs.readFileSync(path.join(root,n)),json=n=>JSON.parse(read(n)),sha=b=>createHash('sha256').update(b).digest('hex');
const scene=json('scene.json'),control=json('scene-direct.json');
assert.deepEqual(control,{...scene,views:scene.views.slice(0,8).map(v=>({...v,bounced:false}))});
assert.equal(scene.views.length,16);assert.equal(control.views.length,8);
const [w,h]=[scene.width,scene.height],n=w*h;
assert.deepEqual([w,h],[1280,720]);
function actual(dir,name,count){
 const t=json(dir+'/told.json');assert(/Apple.*Metal/i.test(t.name)&&!/software|swiftshader|llvmpipe/i.test(t.name));assert.equal(t.views.length,count);
 const r=t.views[7].visibility;assert.equal(r.kind,'native-visibility-phase7-v1');assert.equal(r.frame,7);assert.equal(r.sceneSHA256,sha(read(name)));
 const parts={};
 for(const [kind,v] of Object.entries(r.parts)){const b=read(dir+'/'+v.file);assert.equal(b.length,v.bytes);assert.equal(sha(b),v.sha256);parts[kind]=b;}
 assert.equal(parts.view.length,384);assert.equal(parts.depth.length,n*4);assert.deepEqual(r.parts.depth.layout,{format:'depth32float-le',width:w,height:h});
 assert.equal(parts.seen.length,n*12);assert.equal(parts.drawn.length%8,0);
 return{adapter:t.name,parts,receipt:r};
}
const a=actual('seen','scene.json',16),b=actual('direct','scene-direct.json',8);
assert.equal(a.adapter,b.adapter);
const viewDifferences=[];for(let i=0;i<96;i++){
 const x=a.parts.view.readUInt32LE(4*i),y=b.parts.view.readUInt32LE(4*i);
 if(x!==y)viewDifferences.push({word:i,broad:x,direct:y});
}
const current=[...Array.from({length:16},(_,i)=>i),...Array.from({length:7},(_,i)=>32+i),64,65,95];
const currentDifferences=viewDifferences.filter(v=>current.includes(v.word));
const jitter=Object.fromEntries(['broad','direct'].map((name,i)=>{const v=[a,b][i].parts.view;return[name,{aside:[v.readFloatLE(64*4),v.readFloatLE(65*4)],asideBits:[v.readUInt32LE(64*4),v.readUInt32LE(65*4)],count:v.readUInt32LE(95*4),near:v.readFloatLE(38*4)}]}));
const row=(p,i)=>{const at=i*12;return [p.seen.readUInt32LE(at),p.seen.readUInt32LE(at+4),p.seen.readUInt32LE(at+8)]};
const pixel=i=>{
 const x=i%w,y=Math.floor(i/w),ab=a.parts.depth.readUInt32LE(i*4),bb=b.parts.depth.readUInt32LE(i*4);
 const av=a.parts.depth.readFloatLE(i*4),bv=b.parts.depth.readFloatLE(i*4);
 assert(Number.isFinite(av)&&Number.isFinite(bv));
 return {x,y,broad:{owner:row(a.parts,i),depthBits:ab,depth:av},direct:{owner:row(b.parts,i),depthBits:bb,depth:bv},depthUlpDifference:Math.abs(ab-bb),depthValueDifference:av-bv};
};
let seenDiff=0,thingDiff=0,clusterDiff=0,triangleDiff=0,depthDiff=0,maxUlp=0,depthDiffWhenSeenSame=0;const examples=[];
for(let i=0;i<n;i++){
 const x=row(a.parts,i),y=row(b.parts,i),seen=x.some((v,k)=>v!==y[k]);
 const ab=a.parts.depth.readUInt32LE(i*4),bb=b.parts.depth.readUInt32LE(i*4);
 const av=a.parts.depth.readFloatLE(i*4),bv=b.parts.depth.readFloatLE(i*4);assert(Number.isFinite(av)&&Number.isFinite(bv));
 if(seen){seenDiff++;thingDiff+=x[0]!==y[0];clusterDiff+=x[1]!==y[1];triangleDiff+=x[2]!==y[2];}
 if(ab!==bb){depthDiff++;maxUlp=Math.max(maxUlp,Math.abs(ab-bb));depthDiffWhenSeenSame+=!seen;}
 if((seen||ab!==bb)&&examples.length<16)examples.push(pixel(i));
}
const known=pixel(268*w+313);
const chosen=p=>{const out=new Map;for(let i=0;i<p.length;i+=8){const k=p.readUInt32LE(i)+':'+p.readUInt32LE(i+4);out.set(k,(out.get(k)??0)+1);}return out;};
const old=chosen(a.parts.drawn),now=chosen(b.parts.drawn),chosenChanges=[...new Set([...old.keys(),...now.keys()])].filter(k=>old.get(k)!==now.get(k)).length;
const result={kind:'actual-native-phase7-visibility-diagnostic',adapter:a.adapter,broad:a.receipt,direct:b.receipt,viewDifferences,currentDifferences,jitter,seenDiff,thingDiff,clusterDiff,triangleDiff,depthDiff,maxUlp,depthDiffWhenSeenSame,chosenMultisetChanges:chosenChanges,known,examples,scope:'Exact real depth32float/visibility bits at same existing phase. No assertion that equal-depth tie or ray math is root cause. Original strict seen.equals gate remains independently mandatory.'};
console.log(JSON.stringify(result,null,2));
assert.equal(currentDifferences.length,0,'camera, clip, jitter or frame count differs');
