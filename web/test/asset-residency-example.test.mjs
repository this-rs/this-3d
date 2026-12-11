import test from 'node:test';
import {deepEqual,equal,rejects,throws} from 'node:assert/strict';
import {createResidency} from '../examples/asset-residency/residency.mjs';

const weight={instances:3,decodedBytes:100,texturePixels:8};
const groups=['a','b','c'].map((id,i)=>({id,x:i*10,charge:weight}));
const budget={instances:9,decodedBytes:220,texturePixels:24};
const create=load=>createResidency({groups,budget,range:11,load});
test('admission reserves each group, evicts before loading, and retains overlap',async()=>{
  const events=[];
  const view=create(async id=>{events.push('load:'+id);return {dispose(){events.push('dispose:'+id);}};});
  const first=await view.move(0);
  deepEqual(first.ids,['a','b']);
  const middle=await view.move(10);
  deepEqual(middle.skipped,['c']);deepEqual(middle.trace,[]);
  const last=await view.move(20);
  deepEqual(last.ids,['b','c']);
  deepEqual(last.trace.map(e=>[e.kind,e.id]),[['evict','a'],['reserve','c'],['admit','c']]);
  deepEqual(last.peak,{instances:6,decodedBytes:200,texturePixels:16});
  deepEqual(events,['load:a','load:b','dispose:a','load:c']);
  view.close();deepEqual(view.close(),[]);deepEqual(view.read().ids,[]);
});

test('failed loading releases its reservation without interrupting an overlapping resident group',async()=>{
  let finish;
  const view=create(id=>id==='c'?new Promise((_,fail)=>{finish=fail;}):{dispose(){}});
  await view.move(0);
  const started=view.move(20);
  deepEqual(view.read().ids,['b']);
  deepEqual(view.read().reserved,weight);
  await rejects(view.move(10),/cannot move/);
  throws(()=>view.close(),/loading/);
  finish(new Error('synthetic decode failure'));
  await rejects(started,/synthetic decode failure/);
  deepEqual(view.read().ids,['b']);equal(view.read().reserved.decodedBytes,0);
  deepEqual((await view.move(0)).ids,['a','b']);
  view.close();
});
