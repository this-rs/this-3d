import {test} from 'node:test';
import {strict as a} from 'node:assert';
import {readFileSync} from 'node:fs';
import {verifyQualification} from './check-engine-backlog-qualification.mjs';
const m=JSON.parse(readFileSync(new URL('../docs/engine-backlog-qualification.json',import.meta.url)));
test('each issue that is left open says what it waits for',()=>{
 const r=verifyQualification(m);a.equal(r.count,5);a.equal(r.proven,6);
 a.deepEqual(r.waiting,{partial:2,blocked:1,elsewhere:2});
 a.throws(()=>verifyQualification({...m,provenHere:[...m.provenHere,190]}),/open and proven/);
});
test('a silently omitted or repeated issue is refused',()=>{
 for(const bad of [{...m,issues:m.issues.slice(1)},{...m,issues:[m.issues[1],...m.issues.slice(1)]}])
  a.throws(()=>verifyQualification(bad),/duplicate/);
});
test('no close-ready status, absent negative proof, or evidence-free row',()=>{
 for(const [changes,rx] of [[{status:'done'},/classification/],[{negative:''},/negative/],[{mergedWitnesses:[]},/evidence/]]){
  const copy=structuredClone(m);Object.assign(copy.issues[0],changes);
  a.throws(()=>verifyQualification(copy),rx);
 }
});
test('unknown and circular prerequisites are refused',()=>{
 let copy=structuredClone(m);copy.issues[0].dependsOn=[9999];
 a.throws(()=>verifyQualification(copy),/unknown prerequisite/);
 copy=structuredClone(m);copy.issues.find(r=>r.issue===190).dependsOn=[315];copy.issues.find(r=>r.issue===315).dependsOn=[190];
 a.throws(()=>verifyQualification(copy),/cycle/);
});
