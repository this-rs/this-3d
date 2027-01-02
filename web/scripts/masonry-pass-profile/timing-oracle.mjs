import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
// Nanosecond query results are BigInts, never convert absolute timestamps to Number.
export function timingRows(names,raw,max=256){assert.ok(names.length>0&&names.length<=max&&new Set(names).size===names.length);assert.equal(raw.length,2*names.length);let lo=null,hi=null,sum=0;const rows=[];for(let i=0;i<names.length;i++){const a=BigInt(raw[2*i]),b=BigInt(raw[2*i+1]);assert.ok(a>0n&&b>=a,'Missing or reversed timestamp');const n=b-a;assert.ok(n<=10000000000n,'Unreasonable timestamp duration');lo=lo===null||a<lo?a:lo;hi=hi===null||b>hi?b:hi;sum+=Number(n);rows.push({pass:names[i],durationNs:Number(n)});}assert.ok(hi>lo&&hi-lo<=10000000000n,'Unmeasurable timestamp span');return{rows,sumNs:sum,spanNs:Number(hi-lo)};}
export function geometryRow(a,b,compare){const r=compare(a,b);let allDifferentDepth=0;if(!a.depth.equals(b.depth))for(let i=0;i<a.depth.length;i+=4)if(a.depth.readUInt32LE(i)!==b.depth.readUInt32LE(i))allDifferentDepth++;return{...r,allDifferentDepth,strict:r.onlyA===0&&r.onlyB===0&&r.differentPrimitive===0&&r.differentDepth===0&&allDifferentDepth===0&&r.matched>0};}
export function digestPair(a,b){assert.equal(a.phase,b.phase);for(const h of ['depth','coverage','canonical'])for(const x of [a,b])assert.match(x.hashes[h],/^[a-f0-9]{64}$/);return{phase:a.phase,depth:a.hashes.depth===b.hashes.depth,coverage:a.hashes.coverage===b.hashes.coverage,identity:a.hashes.canonical===b.hashes.canonical};}
export function summary(xs){assert.ok(xs.length&&xs.every(x=>Number.isFinite(x)&&x>=0));const s=[...xs].sort((a,b)=>a-b),q=p=>s[Math.ceil(p*s.length)-1];return{n:s.length,p50:q(.5),p95:q(.95),min:s[0],max:s.at(-1)};}
export function order(cycle,phase){return (cycle+phase)%2?['B','A']:['A','B'];}
// The original independent cooks differ ONLY in observed wall-clock cook seconds.
// First authenticate every individual historical receipt byte-for-byte, then compare
// all semantic fields. Never drop unknown fields or treat the two digests as equal.
const pinnedCook={
 A:{seconds:.87,cook:'05dec2fe94ce67b521b73ec7375d65acba78627b0e21dfb914021b68b988e940',recipe:'cd22ccde264b46688ff73f84039d01933a5dbdcc43b90eb64fa8b801d80009d2',preflight:'58b8e2b3aa25ced4b987a6f045b58626a42aac9d34445a479e1c5b18fd7d01f7'},
 B:{seconds:.9,cook:'bae38c8bec0fc7ef5c8eede402e0603f0af55c6c35d94800c6a7a83bb5051042',recipe:'3c50e3e342f34455259b92e19989968500a4d58d2cd94d0029afd8047fd59c82',preflight:'6ab5241cd1511cbd66ea0d584e9a9e60b168b877bf808c126bd7ec850f1c6c43'},
};
const exactKeys=(value,keys)=>assert.deepEqual(Object.keys(value).sort(),[...keys].sort(),'Unexpected receipt fields');
function semanticPair(a,b,pins){
 const normalized=[];
 for(const [k,x] of [['A',a],['B',b]]){const p=pins[k];
  exactKeys(x.cook,['bones','bytes','center','clusters','levels','matters','pictures','poses','radius','seconds','seenFromTheirFrontOnly','triangles']);
  exactKeys(x.recipe,['source','cooked','publicRenderer']);
  exactKeys(x.recipe.cooked,['sha256','bytes','receiptSHA256','triangles','clusters','levels','stepM','matters']);
  const {seconds,...cook}=x.cook;assert.equal(seconds,p.seconds,'Unexpected historical cook seconds');
  const {receiptSHA256,...cooked}=x.recipe.cooked;assert.equal(receiptSHA256,p.cook,'Wrong cook receipt identity');
  normalized.push({cook,recipe:{...x.recipe,cooked}});
 }
 assert.deepEqual(normalized[0],normalized[1],'Different geometry, material, cook semantic fields or scene');
}
export function verifyPairedInputs(inputs){
 const sha=b=>createHash('sha256').update(b).digest('hex'),parsed={},identity={};
 for(const k of ['A','B']){const p=pinnedCook[k],r=inputs[k];for(const [key,expected] of [['cook',p.cook],['replay',p.cook],['recipe',p.recipe],['preflight',p.preflight]])assert.equal(sha(r[key]),expected,`${k}: unexpected exact ${key} bytes`);
  assert.ok(r.cook.equals(r.replay),'Historical cook/replay bytes differ');const pre=JSON.parse(r.preflight);
  for(const [name,key] of [['masonry.cook.json','cook'],['replay.cook.json','replay'],['render-recipe.json','recipe']])assert.deepEqual(pre.files[name],{bytes:r[key].length,sha256:sha(r[key])},`${k}: preflight file identity differs`);
  parsed[k]={cook:JSON.parse(r.cook),recipe:JSON.parse(r.recipe)};identity[k]={cookSHA256:p.cook,recipeSHA256:p.recipe,preflightSHA256:p.preflight,seconds:p.seconds};
 }
 semanticPair(parsed.A,parsed.B,pinnedCook);return {identities:identity,excludedOnly:['cook.seconds (pinned independently)','recipe.cooked.receiptSHA256 (pinned independently)'],allOtherFieldsEqual:true};
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){const n=['first','second'];const t=timingRows(n,['9007199254740993000','9007199254740993010','9007199254740993030','9007199254740993050']);assert.deepEqual(t,{rows:[{pass:'first',durationNs:10},{pass:'second',durationNs:20}],sumNs:30,spanNs:50});for(const [a,b] of [[['first','first'],['1','2','3','4']],[n,['1','2']],[n,['0','2','3','4']],[n,['2','1','3','4']],[['first'],['1','1']],[['first'],['1','10000000002']]])assert.throws(()=>timingRows(a,b));assert.deepEqual(summary([4,1,2,3]),{n:4,p50:2,p95:4,min:1,max:4});assert.deepEqual(order(0,0),['A','B']);assert.deepEqual(order(1,0),['B','A']);const a={depth:Buffer.from([1,0,0,0])},b={depth:Buffer.from([2,0,0,0])};const cmp=()=>({onlyA:0,onlyB:0,differentDepth:0,differentPrimitive:1,matched:2});assert.equal(geometryRow(a,b,cmp).strict,false);assert.equal(geometryRow(a,b,cmp).allDifferentDepth,1);const h='a'.repeat(64),j='b'.repeat(64),p={phase:1,hashes:{depth:h,coverage:h,canonical:h}},q={phase:1,hashes:{depth:h,coverage:h,canonical:j}};assert.deepEqual(digestPair(p,q),{phase:1,depth:true,coverage:true,identity:false});assert.throws(()=>digestPair(p,{...q,phase:2}));assert.throws(()=>digestPair(p,{...q,hashes:{...q.hashes,depth:'bad'}}));console.log('14/14 synthetic timestamp/order/geometry controls passed; no GPU');
const mockCook={bones:0,bytes:100,center:[0,0,0],clusters:1,levels:1,matters:[{metallic:0}],pictures:0,poses:0,radius:1,seconds:.87,seenFromTheirFrontOnly:false,triangles:2},mockRecipe={source:{sha256:'source'},cooked:{sha256:'geometry',bytes:100,receiptSHA256:pinnedCook.A.cook,triangles:2,clusters:1,levels:1,stepM:.01,matters:[{metallic:0}]},publicRenderer:{width:1600,height:900,cameras:[{eye:[0,0,1]}]}};const A={cook:mockCook,recipe:mockRecipe},B=structuredClone(A);B.cook.seconds=.9;B.recipe.cooked.receiptSHA256=pinnedCook.B.cook;semanticPair(A,B,pinnedCook);for(const mutate of [x=>{x.cook.triangles++},x=>{x.cook.matters[0].metallic=1},x=>{x.cook.extra=true},x=>{x.cook.seconds=.91},x=>{x.recipe.cooked.receiptSHA256=pinnedCook.A.cook},x=>{x.recipe.publicRenderer.cameras[0].eye[2]=2},x=>{x.recipe.cooked.stepM=.02},x=>{x.recipe.extra=true}]){const bad=structuredClone(B);mutate(bad);assert.throws(()=>semanticPair(A,bad,pinnedCook));}assert.throws(()=>verifyPairedInputs({A:{cook:Buffer.from('{}')},B:{}}),/unexpected exact cook bytes/);console.log('10/10 independent receipt/provenance controls passed; no GPU');}
