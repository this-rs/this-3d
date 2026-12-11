import test from 'node:test';
import {deepEqual,equal,ok} from 'node:assert/strict';
import {createWorld} from '@this-rs/3d/world';
import {createDecisionScheduler} from '@this-rs/3d/decisions';
import {lab} from '../examples/world-fixture.mjs';

test('a late controller commits a short movement without stopping the world',async t=>{
  const w=await createWorld(lab);t.after(()=>w.dispose());
  const s=createDecisionScheduler(w),ticket=s.begin('alpha'), pose=w.pose('alpha').position;
  let resolve;
  const slow=new Promise(r=>{resolve=r}).then(action=>ticket.submit(action));
  for(let i=0;i<150;i++)s.step();
  resolve({move:[-1,0],target:'target',ticks:5});
  const submitted=await slow;
  deepEqual([submitted.status,submitted.observedAt,submitted.validatedAt],['queued',0,150]);
  const start=s.step();equal(start.decisions[0].status,'committed');
  deepEqual([start.decisions[0].observedAt,start.receipt.commands[0].observedAt],[0,150]);
  for(let i=0;i<4;i++)s.step();
  ok(w.pose('alpha').position[0]<pose[0]-.06);equal(w.tick,155);
  equal(s.step().receipt.commands.length,0);
});
test('stale, overridden, target-changed and duplicate decisions do not issue commands',async t=>{
  const doc=structuredClone(lab);
  doc.simulation.actors[0].sight=10;
  doc.simulation.paths.push({id:'target',keys:[{tick:0,position:[-3,.4,0]},{tick:20,position:[-5,.4,0]}]});
  doc.simulation.bodies.find(b=>b.id==='target').mode='kinematic';
  const w=await createWorld(doc);t.after(()=>w.dispose());
  const s=createDecisionScheduler(w,{maxAgeTicks:30});
  const ticket=s.begin('alpha');for(let i=0;i<20;i++)s.step();
  equal(ticket.submit({move:[-1,0],target:'target'}).reason,'target-changed');
  equal(ticket.submit({move:[-1,0]}).reason,'superseded');
  const later=s.begin('alpha');for(let i=0;i<31;i++)s.step();
  equal(later.submit({move:[-1,0]}).reason,'expired');
  const override=s.begin('alpha'), alpha=w.actor('alpha');
  const next=s.step([alpha.intent([0,1],w.tick)]);
  equal(next.decisions[0].reason,'manual-override');
  equal(override.submit({move:[-1,0]}).reason,'superseded');
  equal(s.step().receipt.commands.length,0);
});
