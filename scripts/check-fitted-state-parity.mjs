import fs from 'node:fs'; import crypto from 'node:crypto';
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
function load(path){let b=fs.readFileSync(path),n=b.readUInt32LE(12);let j=JSON.parse(b.subarray(20,20+n).toString());let bin=b.subarray(28+n);let views=j.bufferViews.map(v=>hash(bin.subarray(v.byteOffset||0,(v.byteOffset||0)+v.byteLength)));return {j,views,b}}
const a=load(process.argv[2]),b=load(process.argv[3]);
function normalize(o,views){if(Array.isArray(o))return o.map(x=>normalize(x,views));if(o&&typeof o==='object'){let n={};for(const [k,v] of Object.entries(o)){if(k==='fittedCloth')continue;if(k==='bufferView'&&typeof v==='number')n[k]=views[v];else n[k]=normalize(v,views);}return n;}return o;}
let av=a.views,bv=b.views;let counts=new Map;for(let h of bv)counts.set(h,(counts.get(h)||0)+1);let lost=[];for(let h of av){let n=counts.get(h)||0;if(n===0)lost.push(h);else counts.set(h,n-1);}
const extras=[...counts.values()].reduce((s,n)=>s+n,0);
let groups={};for(let k of ['accessors','images','materials','nodes','skins','animations','meshes']){
 let aa=(a.j[k]||[]).map(x=>JSON.stringify(normalize(x,av))),bb=(b.j[k]||[]).map(x=>JSON.stringify(normalize(x,bv)));
 // Remove empty extras left by deleting fittedCloth.
 const scrub=s=>s.replaceAll(',"extras":{"this":{}}','').replaceAll(',"extras":{}','');
 let bad=[];for(let i=0;i<Math.max(aa.length,bb.length);i++)if(scrub(aa[i]||'')!==scrub(bb[i]||''))bad.push(i);
 groups[k]={baseline:aa.length,candidate:bb.length,identical:Math.max(aa.length,bb.length)-bad.length,mismatch:bad};
}
let garment=[];for(let m of b.j.meshes)for(let p of m.primitives){let st=p.extras?.this?.fittedCloth;if(st)garment.push({...st,bytes:b.j.bufferViews[st.bufferView].byteLength,digest:bv[st.bufferView]});}
console.log(JSON.stringify({baselineBytes:a.b.length,candidateBytes:b.b.length,baselineViews:av.length,candidateViews:bv.length,lostBaselineViews:lost,additionalViews:extras,groups,garment},null,2));
if(lost.length!==0 || extras!==3 || Object.values(groups).some(g=>g.mismatch.length) ||
   garment.length!==2 || new Set(garment.map(g=>g.supportBufferView)).size!==1 ||
   garment.some(g=>g.status!=='retained'||g.schema!=='THISFIT3-PACK1'||g.digest!==g.packedSha256)){
    throw Error('fitted state changed original resources or failed shared transport');
}
