// This file must be the first thing that initialises the physics backend in
// its process: the defect it guards against only shows when the very first
// worlds are created at the same time.
import test from 'node:test';
import {deepEqual, equal, notDeepEqual, ok} from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createWorld} from '@this-rs/3d/world';
import {lab} from '../support/world-fixture.mjs';

const walk=world=>world.step([world.actor('alpha').intent([1,0],world.tick)]);

test('worlds created at the same time, before any other, are separate worlds',async t=>{
  const worlds=await Promise.all([createWorld(lab),createWorld(lab),createWorld(lab)]);
  t.after(()=>{for(const world of worlds)world.dispose();});
  const [first,second,third]=worlds, start=second.pose('alpha');
  // Stepping one leaves the others where they were.
  const receipt=walk(first);
  deepEqual(second.pose('alpha'),start);deepEqual(third.pose('alpha'),start);
  equal(second.tick,0);
  notDeepEqual(first.pose('alpha'),start);
  // The same step on each gives the same receipt, and they stay equal tick after tick.
  deepEqual(walk(second),receipt);deepEqual(walk(third),receipt);
  for(let tick=1;tick<40;tick++){
    const row=walk(first);
    deepEqual(walk(second),row);deepEqual(walk(third),row);
  }
  // Closed form: forty ticks at 2 m/s move the actor 4/3 m, not three times that.
  const moved=first.pose('alpha').position[0]-start.position[0];
  ok(Math.abs(moved-40*2/60)<1e-3,`moved ${moved} m`);
  // A world created alone afterwards replays the same journal.
  const alone=await createWorld(lab);
  t.after(()=>alone.dispose());
  for(const row of first.journal())deepEqual(alone.step(row.commands),row);
  deepEqual(alone.checkpoint(),first.checkpoint());deepEqual(second.checkpoint(),first.checkpoint());
});

test('worlds restored at the same time in a fresh process are separate worlds too',async t=>{
  const source=await createWorld(lab);
  t.after(()=>source.dispose());
  for(let tick=0;tick<10;tick++)walk(source);
  const program=`
    import {createWorld} from '@this-rs/3d/world';
    import {lab} from './support/world-fixture.mjs';
    let text='';for await(const chunk of process.stdin)text+=chunk;
    const snapshot=JSON.parse(text,(key,value)=>value?.base64===undefined?value:new Uint8Array(Buffer.from(value.base64,'base64')));
    const [a,b]=await Promise.all([createWorld(lab,{snapshot}),createWorld(lab,{snapshot})]);
    const before=b.pose('alpha');
    const receipt=a.step([a.actor('alpha').intent([1,0],a.tick)]);
    console.log(JSON.stringify({before,after:b.pose('alpha'),ticks:[a.tick,b.tick],receipt}));`;
  const done=spawnSync(process.execPath,['--input-type=module','-e',program],{input:JSON.stringify(source.checkpoint(),(key,value)=>value instanceof Uint8Array?{base64:Buffer.from(value).toString('base64')}:value),encoding:'utf8',timeout:60_000});
  equal(done.status,0,done.stderr);
  const child=JSON.parse(done.stdout);
  deepEqual(child.after,child.before,'stepping one restored world moved the other');
  deepEqual(child.ticks,[11,10]);
  deepEqual(child.before,JSON.parse(JSON.stringify(source.pose('alpha'))));
  deepEqual(child.receipt,JSON.parse(JSON.stringify(walk(source))),'and it continues like the world it was saved from');
});
