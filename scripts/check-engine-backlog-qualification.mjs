import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';

const knownSnapshot = [6,14,15,165,166,168,169,170,171,172,173,174,175,176,177,178,179,180,185,190,209];
const tracks = new Set(['assets','physics','runtime','qualification']);
const states = new Set(['roadmap','partial']);
const bad = message => { throw new Error('engine qualification: '+message); };
const isIssue = n => Number.isSafeInteger(n) && n > 0;
const uniqueIds = xs => Array.isArray(xs) && xs.every(isIssue) && new Set(xs).size===xs.length;

export function verifyQualification(m) {
 if (m?.schema!==1 || !/^[0-9a-f]{40}$/.test(m.baseline??'') ||
    m.snapshot!=='2026-12-15' || !uniqueIds(m.prerequisitesOutsideSnapshot) ||
    !Array.isArray(m.issues)) bad('invalid baseline or snapshot');
 const ids=m.issues.map(x=>x?.issue);
 if (!uniqueIds(ids) || ids.length!==knownSnapshot.length ||
    knownSnapshot.some(n=>!ids.includes(n))) bad('missing, duplicate, or unexpected issue');
 const rows=new Map(m.issues.map(x=>[x.issue,x]));
 for(const r of rows.values()){
  if(!tracks.has(r.track)||!states.has(r.status))bad('invalid classification #'+r.issue);
  for(const field of ['title','current','nextProof','negative'])
   if(typeof r[field]!=='string'||r[field].trim().length<4||r[field].length>1000)bad('missing or oversized '+field+' for #'+r.issue);
  if(!uniqueIds(r.mergedWitnesses)||!r.mergedWitnesses.length)bad('no admissible evidence for #'+r.issue);
  if(!uniqueIds(r.dependsOn)||r.dependsOn.some(x=>!rows.has(x)&&!m.prerequisitesOutsideSnapshot.includes(x)))bad('unknown prerequisite for #'+r.issue);
 }
 const done=new Set(),active=new Set();
 function visit(n){
  if(active.has(n))bad('dependency cycle at #'+n);
  if(done.has(n)||!rows.has(n))return;
  active.add(n);
  for(const d of rows.get(n).dependsOn)visit(d);
  active.delete(n);done.add(n);
 }
 for(const n of ids)visit(n);
 return {baseline:m.baseline,count:ids.length,qualifiedForClosure:0,
  tracks:Object.fromEntries([...tracks].map(t=>[t,m.issues.filter(r=>r.track===t).length]))};
}

if (process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href) {
 try{
  const path=process.argv[2]??new URL('../docs/engine-backlog-qualification.json',import.meta.url);
  const bytes=readFileSync(path);
  if(bytes.length>128*1024)bad('snapshot too large');
  console.log(JSON.stringify(verifyQualification(JSON.parse(bytes))));
 }catch(e){console.error(e.message);process.exitCode=1;}
}
