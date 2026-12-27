// Real cooked fixture bytes plus explicit synthetic hardware-limit negatives.
// Does not create a GPU or claim live hardware capacity.
import fs from 'node:fs'; import path from 'node:path'; import assert from 'node:assert/strict';
import {auditShadowTree,planShadowRooms,shadowTallyReport} from './shadow-budget.mjs';
const [repo,clus]=process.argv.slice(2);assert(repo&&clus);
const frame=JSON.parse(fs.readFileSync(path.join(repo,'crates/clusters/gpu/frame.json')));
const raw=fs.readFileSync(clus);assert.equal(raw.length%4,0);const words=new Uint32Array(raw.buffer.slice(raw.byteOffset,raw.byteOffset+raw.length));
const tree=auditShadowTree(words);assert.deepEqual(tree,{nodes:63,clusters:6765,leafRanges:423,triangles:277520});
const limits={maxStorageBufferBindingSize:128*1024*1024,maxBufferSize:256*1024*1024,maxComputeWorkgroupsPerDimension:65535};
const plan=planShadowRooms(tree,frame,limits);assert.equal(plan.viewers,120);assert.equal(plan.clusterBound,811800);assert.equal(plan.castUpperBound,6765*1024);assert.deepEqual(plan.rooms,{near:8192,pages:1024,clusters:811840,casts:1677696});assert.equal(plan.memory.castBytes,134215680);assert.equal(plan.memory.listBytes,14562304);assert.equal(plan.memory.additionalBytes,132525056);assert.equal(plan.castUpperBoundFullyReserved,false);
const smaller=planShadowRooms(tree,frame,{...limits,maxStorageBufferBindingSize:64*1024*1024});assert(smaller.rooms.casts<plan.rooms.casts&&smaller.rooms.casts>=1<<17&&smaller.memory.castBytes<=64*1024*1024);assert.equal(smaller.rooms.clusters,plan.rooms.clusters);
assert.throws(()=>planShadowRooms(tree,frame,{...limits,maxStorageBufferBindingSize:8*1024*1024}),/exceeds storage|smaller than/);
assert.throws(()=>planShadowRooms(tree,frame,{...limits,maxComputeWorkgroupsPerDimension:1024}),/dispatch limit/);
const dup=words.slice();const leaf=[];for(let i=32;i<words[4];i+=12)if(words[i+7]>>>31)leaf.push(i+7);dup[leaf[1]]=dup[leaf[0]];assert.throws(()=>auditShadowTree(dup),/duplicate cluster reference/);
const bad=structuredClone(frame);bad.buffers.casts.words=21;assert.throws(()=>planShadowRooms(tree,bad,limits),/layout changed/);
const tally=(many,room)=>[0,1,1,many,0,room,0,0];assert.deepEqual(shadowTallyReport(plan,tally(plan.rooms.clusters,plan.rooms.clusters),tally(plan.rooms.casts,plan.rooms.casts)).overflow,[]);assert.deepEqual(shadowTallyReport(plan,tally(plan.rooms.clusters+1,plan.rooms.clusters),tally(plan.rooms.casts+1,plan.rooms.casts)).overflow,['clusters','casts']);assert.throws(()=>shadowTallyReport(plan,tally(1,1),tally(1,plan.rooms.casts)),/actual room differs/);
console.log('7/7 shadow-budget controls passed on the actual cooked geometry with synthetic device limits; no GPU');
