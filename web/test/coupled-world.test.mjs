import test from 'node:test';
import {deepEqual, equal, ok, rejects, throws} from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createCoupledWorld} from '@this-rs/3d/coupled-world';
import {createGrip} from '@this-rs/3d/grip';
import {createDecisionScheduler} from '@this-rs/3d/decisions';
import {createPilot} from '../examples/vivarium/pilot.js';

const wasm = await readFile(new URL('../build/field.wasm', import.meta.url));
const vivarium = JSON.parse(await readFile(new URL('../examples/vivarium/scenario.json', import.meta.url)));
const probe = {
  format: 'this.coupled/1',
  world: {
    format: 'this.world/1',
    scene: {version:'2', nodes:[{
      id:'probe', position:[.5,.5,.5], primitive:{kind:'sphere', radius:.1},
    }]},
    simulation: {
      gravity:[0,0,0],
      bodies:[{id:'probe', mode:'kinematic', shape:{kind:'sphere',radius:.1}}],
      paths:[{id:'probe',keys:[
        {tick:0,position:[.5,.5,.5]}, {tick:1,position:[1,.5,.5]}, {tick:2,position:[2,.5,.5]},
      ]}],
    },
  },
  field: {size:[2,1,1],origin:[0,0,0],spacing:1,diffusion:[0,0],rates:[0,0],
    sources:[{id:'probe',perSecond:[60,120]}]},
};
async function open(t, doc, snapshot) {
  const w = await createCoupledWorld(doc, {wasm, snapshot, journalLimit:8});
  t.after(() => w.dispose());
  return w;
}

test('sources follow committed poses, split their mass, and stop outside the half-open box', async t => {
  const src = structuredClone(probe);
  const w = await open(t, src);
  src.field.sources[0].perSecond[0] = 0;
  w.step();
  deepEqual([...w.values()], [1,0,2,0]);
  w.step();
  deepEqual(w.sample([1,.5,.5]), {concentration:[1,2],gradient:[-.5,0,0]});
  deepEqual([...w.values()], [1.5,.5,3,1]);
  w.values().fill(-1);
  w.step();
  deepEqual(w.totals(), [2,4]);
  equal(w.sample([2,.5,.5]), undefined);
  throws(() => w.sample([NaN,0,0]));
  w.dispose();
  throws(() => w.values(), /disposed/);
  throws(() => w.step(), /disposed/);
});

test('the upper face stays excluded at nonzero origins and non-binary spacing', async t => {
  const field = {...probe.field,origin:[1,0,0],spacing:.1};
  const w = await open(t,{...probe,field});
  equal(w.sample([1.2,0,0]), undefined);
  ok(w.sample([1.19,0,0]));
  const seeds = [{position:[1.2,0,0],amount:[1,0]}];
  await rejects(createCoupledWorld({...probe,field:{...field,seeds}},{wasm}),/seed/);
  const large = await open(t,{...probe,field:{...field,origin:[999999,0,0],spacing:10}});
  ok(large.sample([1000004,5,5]));
});

test('the WASM ABI uses cubic volumes, the native six-face split and backward conversion', async t => {
  const field = {size:[3,3,3],origin:[0,0,0],spacing:.5,diffusion:[1.875,0],rates:[60,0],
    seeds:[{position:[.75,.75,.75],amount:[1,0]}]};
  const w = await open(t, {...probe,field});
  deepEqual(w.totals(), [1,0]);
  w.step();
  const expected = new Float64Array(54);
  for (const i of [13,40]) {
    expected[i] = 1;
    for (const d of [1,3,9]) expected[i-d] = expected[i+d] = .5;
  }
  deepEqual(w.values(), expected);
  deepEqual(w.totals(), [.5,.5]);
  deepEqual(w.sample([.25,.75,.75]).gradient, [.5,0,0]);
});

test('invalid grids, bindings and binary kernels never start a world', async () => {
  const invalid = [
    {size:[32769,1,1]}, {size:[0,2,3]}, {size:[1.5,2,1]}, {size:[100,100,100]},
    {spacing:0}, {rates:[-1,2]}, {diffusion:[Infinity,0]}, {diffusion:[61,1]},
    {seeds:[{position:[2,.5,.5], amount:[1,1]}]}, {sources:[{id:'other',perSecond:[1,1]}]},
    {sources:[...probe.field.sources,...probe.field.sources]}, {advection:true},
  ];
  for (const change of invalid) {
    await rejects(createCoupledWorld({...probe,field:{...probe.field,...change}},{wasm}),/field|grid/i);
  }
  await rejects(createCoupledWorld({...probe,school:{bodies:['probe']}},{wasm}), /dynamic/);
  await rejects(createCoupledWorld(probe, {wasm:Uint8Array.of(0,97,115,109,1,0,0,0)}), /ABI/);
  await rejects(createCoupledWorld(probe, {}), /WASM/);
});

test('a rejected batch never publishes a field tick or consumes a queued plan', async t => {
  const w = await open(t, vivarium);
  const scheduler = createDecisionScheduler(w);
  const ticket = scheduler.begin('pilot');
  equal(ticket.submit({move:[1,0], ticks:2}).status, 'queued');
  const grip = createGrip(w, {actor:'pilot', bodies:['beacon']});
  const held = grip.sample({observedAt:0,body:'beacon',offset:[0,.8,0]});
  equal(held.status, 'holding');
  const before = w.values();
  throws(() => w.step([{actor:'pilot',observedAt:1,move:[1,0]}]), /stale/);
  throws(() => scheduler.step([], {wrenches:[{...held.wrenches[0],atTick:1}]}), /stale/);
  equal(w.tick,0);
  deepEqual(w.values(), before);
  deepEqual(w.journal(), []);
  const override = {body:'fish-01', atTick:0, force:[0,0,0]};
  const {receipt,decisions} = scheduler.step([], {wrenches:[...held.wrenches,override]});
  equal(decisions[0].status, 'committed');
  equal(receipt.commands[0].actor, 'pilot');
  equal(receipt.wrenches.length, vivarium.school.bodies.length + 1);
  deepEqual(receipt.wrenches.find(w => w.body === 'fish-01').force, override.force);
  ok(scheduler.step().receipt.wrenches.find(w => w.body === 'fish-01').force.some(Boolean));
});

test('host accessors cannot overwrite a staged field or dispose an active step', async t => {
  const w = await open(t, vivarium);
  for (const get of [() => w.step(), () => w.dispose()]) {
    const command = w.actor('pilot').intent([0,0],0);
    Object.defineProperty(command,'observedAt',{get});
    throws(() => w.step([command]), /in progress/);
    equal(w.tick,0);
    deepEqual(w.totals(),[8,0]);
  }
  const command = w.actor('pilot').intent([0,0],0);
  let reads = 0;
  Object.defineProperty(command.move,'0',{get:() => ++reads === 1 ? 0 : () => 1});
  w.step([command]);
  equal(reads,1);
  equal(w.tick,1);
  ok(Math.abs(w.totals().reduce((a,b) => a+b) - (8+28/60)) < 1e-10);
});

test('coupled restore rejects mismatched clocks, field data, producer, source and kernel', async t => {
  const w = await open(t, probe);
  w.step();
  const s = w.checkpoint();
  for (const change of [
    {format:'other'}, {tick:2}, {kernel:'other'}, {source:''}, {values:[1,2]},
    {values:[1,0,-1,0]}, {values:[1,NaN,2,0]},
    {world:{...s.world, physics:{...s.world.physics,producer:'old'}}},
  ]) await rejects(createCoupledWorld(probe, {wasm,snapshot:{...s,...change}}));
  const other = structuredClone(probe);
  other.field.rates[1] = 2;
  await rejects(createCoupledWorld(other,{wasm,snapshot:s}), /source/);
  other.field = probe.field;
  other.world.seed = 123;
  await rejects(createCoupledWorld(other,{wasm,snapshot:s}), /document/);
  s.values[0] = 0;
  deepEqual(w.totals(), [1,2]);
});

test('the same actions resume exactly with both field and moving bodies mid-carry', async t => {
  const w = await open(t, vivarium);
  const play = createPilot(w);
  for (let i=0; i<30; ++i) play([1,0],true);
  const restored = await open(t, vivarium, w.checkpoint());
  const resume = createPilot(restored);
  for (let i=0; i<75; ++i) {
    const move = i<35 ? [0,-1] : [0,0];
    deepEqual(resume(move,i<36), play(move,i<36));
  }
  deepEqual(w.values(),restored.values());
  for (const id of ['beacon','pilot',...vivarium.school.bodies]) deepEqual(restored.pose(id),w.pose(id));
  deepEqual(restored.journal(),w.journal());
  equal(restored.journalStartTick,98);
});

test('paired 8 s vivarium trial isolates response to a moving source and accounts for both species', async t => {
  async function trial(attraction) {
    const src = structuredClone(vivarium);
    src.school.config.attraction = attraction;
    const w = await open(t,src);
    const play = createPilot(w);
    for (let i=0; i<480; ++i) {
      const {status} = play([i<134 ? 1 : 0,0], i<135);
      equal(status,i<135 ? 'holding' : 'released');
    }
    const [a,b] = w.totals();
    ok(Math.abs(a+b-(8+28*8)) < 1e-9 && b>0);
    const point = w.pose('beacon').position;
    ok(point[0]>2);
    const distances = src.school.bodies.map(id => Math.hypot(...w.pose(id).position.map((x,k) => x-point[k])));
    return {point,mean:distances.reduce((x,y)=>x+y,0)/distances.length};
  }
  const enabled = await trial(vivarium.school.config.attraction);
  const control = await trial(0);
  deepEqual(enabled.point,control.point);
  ok(enabled.mean + .5 < control.mean);
  console.log('Mean distance to beacon (m)', {enabled:enabled.mean,control:control.mean});
});

test('coupled migration preserves both clocks, field cells and kernel with a real historical inner World',async t=>{
  const {migrateTrustedCheckpoint,ACCEPT_PHYSICS_CHANGE}=await import('@this-rs/3d');
  const historic=JSON.parse(await readFile(new URL('./fixtures/checkpoint-migration.json',import.meta.url)),(_,v)=>
    v?.base64?Uint8Array.from(Buffer.from(v.base64,'base64')):v);
  const doc={format:'this.coupled/1',world:historic.source,
    field:{size:[2,1,1],origin:[0,0,0],spacing:1,diffusion:[0,0],rates:[0,0],seeds:[{position:[.5,.5,.5],amount:[1,2]}]}};
  const w=await open(t,doc);w.step();w.step();
  const current=w.checkpoint();
  // Actual pre-267 rigid bytes; current field bank with the identical source,
  // kernel and tick. This specifically qualifies the nested owner boundary.
  const snapshot={...current,world:historic.fixtures[0].snapshot};
  await rejects(createCoupledWorld(doc,{wasm,snapshot}),/producer/);
  const restore=(snapshot,checkpointMigration)=>createCoupledWorld(doc,{wasm,snapshot,checkpointMigration});
  const {checkpoint,report}=await migrateTrustedCheckpoint(snapshot,{mode:ACCEPT_PHYSICS_CHANGE,restore});
  equal(report.determinism,'not-guaranteed');
  equal(checkpoint.tick,2);
  deepEqual(checkpoint.values,current.values);
  equal(checkpoint.kernel,current.kernel);
  const resumed=await open(t,doc,checkpoint);
  deepEqual(resumed.pose('shot'),historic.fixtures[0].poses[1][1]);
  await rejects(migrateTrustedCheckpoint({...snapshot,kernel:'invalid'},
    {mode:ACCEPT_PHYSICS_CHANGE,restore}),/kernel/);
});

test('the field and the World are two sides of a network: what bodies give off is what the field takes in', async t => {
  const w = await open(t, structuredClone(vivarium)), first = w.totals(), ids = vivarium.world.simulation.bodies.map(b => b.id);
  const rate = vivarium.field.sources.reduce((sum, {perSecond: [a, b]}) => sum + a + b, 0), pushed = ids.find(id => vivarium.school.bodies.includes(id));
  let steered = [0, 0, 0];
  for (let k = 0; k < 90; k++) {
    // The one that the host pushes is not steered in that tick.
    const wrenches = k % 9 === 4 ? [{body: pushed, atTick: k, force: [0, .25, 0]}] : [];
    const receipt = w.step([], {wrenches});
    const rows = receipt.wrenches ?? [];
    equal(rows.filter(row => row.body === pushed).length, 1);
    if (wrenches.length) deepEqual(rows.find(row => row.body === pushed).force, [0, .25, 0]);
    for (const {body, force} of rows) if (!(wrenches.length && body === pushed)) steered = steered.map((v, c) => v + force[c] / 60);
  }
  const {links: [given, push], sides: [field, world]} = w.exchange(), total = w.totals();
  ok(Math.abs(total[0] + total[1] - first[0] - first[1] - rate * 1.5) < 1e-9 * rate, 'all that was given off is there');
  ok(Math.abs(given.passed.substance[0] + rate * 1.5) < 1e-9 * rate, 'and is told');
  ok(field.verified && field.worstResidual.substance[0] < 1e-10 && !world.verified, JSON.stringify(field.worstResidual));
  push.passed.momentum.forEach((v, c) => ok(Math.abs(v - steered[c]) < 1e-9, 'what steers them pushes the medium back: ' + v + ' ' + steered[c]));
  // A World that refuses leaves the field where it was, the bank that was written to unseen.
  const kept = structuredClone(w.checkpoint());
  throws(() => w.step([], {wrenches: [{body: 'nobody', atTick: w.tick, force: [1, 0, 0]}]}));
  deepEqual(w.checkpoint(), kept);
  const other = await open(t, structuredClone(vivarium), kept);
  for (let k = 0; k < 20; k++) { w.step(); other.step(); }
  deepEqual(other.checkpoint(), w.checkpoint());
});
