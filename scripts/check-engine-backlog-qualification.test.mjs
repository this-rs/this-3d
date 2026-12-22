import {test} from 'node:test';
import {strict as a} from 'node:assert';
import {readFileSync} from 'node:fs';
import {verifyQualification} from './check-engine-backlog-qualification.mjs';
const m=JSON.parse(readFileSync(new URL('../docs/engine-backlog-qualification.json',import.meta.url)));
test('each of the 7 qualified issues has a named verification gate',()=>{
 const r=verifyQualification(m);a.equal(r.count,7);a.equal(r.qualifiedForClosure,0);
 a.deepEqual(r.tracks,{assets:3,physics:1,runtime:1,qualification:2});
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
 // No remaining row depends on another: the cycle is made of two of them.
 copy=structuredClone(m);copy.issues.find(r=>r.issue===14).dependsOn=[15];copy.issues.find(r=>r.issue===15).dependsOn=[14];
 a.throws(()=>verifyQualification(copy),/cycle/);
});
