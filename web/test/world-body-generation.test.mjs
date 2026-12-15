import test from 'node:test';
import {deepEqual,equal,ok,throws} from 'node:assert/strict';
import {createWorld} from '@this-rs/3d/world';
const sphere={kind:'sphere',radius:.3};
const doc={format:'this.world/1',scene:{version:'2',nodes:[
  {id:'payload',position:[0,2,0],primitive:sphere},
  {id:'other',position:[3,2,0],primitive:sphere},
  {id:'actor',position:[-4,0,0],primitive:sphere},
]},simulation:{actors:[{id:'actor',speed:2}],bodies:[
  {id:'payload',mode:'dynamic',activation:'host',shape:sphere},
  {id:'other',mode:'dynamic',shape:sphere},
]}};
const create=async(t,opts)=>{const world=await createWorld(doc,opts);t.after(()=>world.dispose());return world;};
const replay=(target,r)=>target.step(r.commands,{wrenches:r.wrenches,despawns:r.despawns,spawns:r.spawns});
const setBirth=(w)=>w.step([],{spawns:[{body:'payload',atTick:w.tick}]});
test('existing body+tick alone accepts a different birth after restore; legacy syntax stays compatible',async t=>{
  const a=await create(t), cold=a.checkpoint();setBirth(a);
  const old=a.rigidBodyReference?.('payload')??{body:'payload',generation:1};
  const b=await create(t,{snapshot:cold});b.step();setBirth(b);
  equal(b.tick,2);
  const before=b.rigidBodyKinematics('payload').linearVelocity[0];
  const r=b.step([],{wrenches:[{body:old.body,atTick:2,force:[4,0,0]}]});
  equal(r.wrenches[0].generation,undefined);
  ok(b.rigidBodyKinematics('payload').linearVelocity[0]>before);
});
test('birth reference distinguishes branch generations and stale final option rejects whole batch',async t=>{
  const a=await create(t), cold=a.checkpoint();equal(a.rigidBodyReference('payload'),undefined);
  deepEqual(a.rigidBodyReference('other'),{body:'other',generation:0});
  equal(a.rigidBodyReference('actor'),undefined);
  setBirth(a);const old=a.rigidBodyReference('payload');deepEqual(old,{body:'payload',generation:1});
  const b=await create(t,{snapshot:cold});b.step();setBirth(b);
  const valid=b.rigidBodyReference('payload');
  deepEqual(valid,{body:'payload',generation:2});
  const before=b.checkpoint(),journal=b.journal(),frame=b.pose('other');
  const actor=b.actor('actor').intent([1,0],2);
  for(const generation of [old.generation,0,-1,2.1,NaN,null]){
    throws(()=>b.step([actor],{wrenches:[{body:'other',atTick:2,force:[4,0,0]}],
      despawns:[{body:old.body,generation,atTick:2}]}),/generation/);
    throws(()=>b.step([actor],{wrenches:[{body:'other',atTick:2,force:[4,0,0]},
      {body:old.body,generation,atTick:2,force:[4,0,0]}]}),/generation/);
  }
  deepEqual(b.checkpoint(),before);deepEqual(b.journal(),journal);deepEqual(b.pose('other'),frame);
  const result=b.step([actor],{wrenches:[{...valid,atTick:2,force:[4,0,0]}]});
  equal(result.wrenches[0].generation,2);
  const removal=b.step([],{despawns:[{...valid,atTick:3}]});
  equal(removal.despawns[0].generation,2);
  equal(b.rigidBodyReference('payload'),undefined);
  const resumed=await create(t,{snapshot:before});
  deepEqual(resumed.rigidBodyReference('payload'),valid);
  deepEqual(replay(resumed,result),result);deepEqual(replay(resumed,removal),removal);
  const fresh=await create(t);
  for(const r of b.journal())deepEqual(replay(fresh,r),r);
  deepEqual(resumed.checkpoint(),b.checkpoint());deepEqual(fresh.checkpoint(),b.checkpoint());
});
