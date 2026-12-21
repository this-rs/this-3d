import {test} from 'node:test';
import {strict as a} from 'node:assert';
import {readFileSync} from 'node:fs';
import {verifyQualification} from './check-engine-backlog-qualification.mjs';
const m=JSON.parse(readFileSync(new URL('../docs/engine-backlog-qualification.json',import.meta.url)));
test('each of the 14 qualified issues has a named verification gate',()=>{
 const r=verifyQualification(m);a.equal(r.count,14);a.equal(r.qualifiedForClosure,0);
 a.deepEqual(r.tracks,{assets:4,physics:5,runtime:2,qualification:3});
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
 copy=structuredClone(m);copy.issues.find(r=>r.issue===166).dependsOn=[175]; // #175 depends on #166.
 a.throws(()=>verifyQualification(copy),/cycle/);
});
