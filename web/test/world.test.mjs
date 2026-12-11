import {deepEqual, equal, ok, rejects, throws} from 'node:assert/strict';
import test from 'node:test';
import {createWorld} from '@this-rs/3d/world';
import {lab} from '../examples/world-fixture.mjs';

test('one scene drives a commanded actor and a kinematic platform with no renderer',async t=>{
  const w=await createWorld(lab);t.after(()=>w.dispose());
  const a=w.actor('alpha'),b=w.actor('beta');
  ok(!b.observe().visible.some(x=>x.id==='target'));
  w.step();
  const actual=a.observe();
  ok(actual.visible.some(x=>x.id==='target'));
  ok(!b.observe().visible.some(x=>x.id==='target'));
  for(let i=0;i<80;i++) w.step([a.intent([1,0],w.tick)]);
  ok(w.journal().some(e=>e.events.some(x=>x.id==='alpha'&&x.blocked)));
  ok(w.pose('alpha').position[0]<-.5);
  ok(Math.abs(w.pose('platform').position[0]-81/40)<1e-5);
});

test('fresh replay, partial restore and per-actor scope with equal typed receipts',async t=>{
  const save=await createWorld(lab);t.after(()=>save.dispose());
  const a=save.actor('alpha');
  const command=tick=>[a.intent(tick<20?[1,0]:[0,1],tick)];
  for(let i=0;i<35;i++)save.step(command(i));
  const snapshot=structuredClone(save.checkpoint());
  const recovered=await createWorld(lab,{snapshot});t.after(()=>recovered.dispose());
  for(let i=35;i<80;i++)deepEqual(recovered.step(command(i)),save.step(command(i)));
  const independent=await createWorld(lab);t.after(()=>independent.dispose());
  for(const entry of save.journal())deepEqual(independent.step(entry.commands),entry);
  deepEqual(independent.pose('alpha'),recovered.pose('alpha'));
  const other=await createWorld({...lab,seed:43});t.after(()=>other.dispose());
  ok(other.pose('alpha').position[0]!==independent.pose('alpha').position[0]);
  await rejects(createWorld({...lab,seed:43},{snapshot}),/does not match/);
});
test('stale and malformed commands produce no tick or journal entry',async t=>{
  const w=await createWorld(lab);t.after(()=>w.dispose());
  const a=w.actor('alpha'),b=w.actor('beta');
  w.step();
  const before=w.pose('alpha');
  throws(()=>w.step([a.intent([1,0],w.tick),b.intent([0,1],0)]),/stale/);
  throws(()=>w.step([a.intent([1,1],w.tick)]),/invalid/i);
  equal(w.tick,1);equal(w.journal().length,1);deepEqual(w.pose('alpha'),before);
});

test('bounded journal keeps an explicit first retained tick',async t=>{
  const w=await createWorld(lab,{journalLimit:2});t.after(()=>w.dispose());
  for(let i=0;i<5;i++)w.step();
  deepEqual(w.journal().map(e=>e.tick),[4,5]);
  equal(w.journalStartTick,4);
});

test('fallen bodies emit one despawn event and restored worlds keep its explanation',async t=>{
  const source=structuredClone(lab);
  source.scene.nodes.push({id:'falling',position:[18,1,0],mesh:{positions:[0,0,0,1,0,0,0,1,0],indices:[0,1,2]}});
  source.simulation.bodies.push({id:'falling',mode:'dynamic',shape:{kind:'sphere',radius:.1}});
  const w=await createWorld(source);t.after(()=>w.dispose());
  let event;
  for(let i=0;i<100;i++){
    const r=w.step();
    if(r.despawned.length){equal(event,undefined);event=r.despawned[0];equal(event.tick,r.tick);}
  }
  equal(event.id,'falling');equal(event.reason,'below-world');
  equal(w.pose('falling'),undefined);deepEqual(w.removal('falling'),event);
  const reopened=await createWorld(source,{snapshot:w.checkpoint()});t.after(()=>reopened.dispose());
  deepEqual(reopened.removal('falling'),event);
  deepEqual(reopened.step(),w.step());
});
