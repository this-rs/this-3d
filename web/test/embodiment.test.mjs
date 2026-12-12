import {deepEqual,equal,ok,rejects,throws} from 'node:assert/strict';
import test from 'node:test';
import {bindActorMemory,createObrainPerceptStore} from '@this-rs/3d/embodiment';
import {createWorld} from '@this-rs/3d/world';
import {lab} from '../examples/world-fixture.mjs';

const binding = {worldId:'yard',sessionId:'run-1',actorId:'alpha'};
const hasTarget = event => event.observation.visible.some(p => p.id==='target');

// Narrow binding double for dependency-free CI. The optional restart example
// exercises both actual native GQL and a fresh reader process.
function database(nodes=[]) {
  return {
    nodes,
    async execute(query,{agent,tick,through}) {
      ok(query.includes('p._agent = $agent'));
      ok(!query.includes(agent));
      const limit = Number(/LIMIT (\d+)$/.exec(query)[1]);
      const rows = nodes.filter(n => n._agent===agent && (tick===undefined ? n._tick<=through : n._tick===tick))
        .sort((a,b) => b._tick-a._tick).slice(0,limit)
        .map(n => ({eventId:n._uuid,sourceId:n._agent,t:n._tick,payload:n._data}));
      return {toArray:() => rows};
    },
    createNode(labels,properties) {
      deepEqual(labels,['WorldPercept']);
      nodes.push(properties);
    },
    checkpoint() {},
  };
}

test('two observers retain their respective views after restoring both stores',async t => {
  const db = database();
  const world = await createWorld(lab);
  t.after(() => world.dispose());
  const store = createObrainPerceptStore(db);
  const a = bindActorMemory(world,{...binding,store});
  const b = bindActorMemory(world,{...binding,actorId:'beta',store});
  const first = a.remember();
  world.step();
  const [alpha,beta] = await Promise.all([first,b.remember()]);
  equal(alpha.observation.tick,0);
  equal(beta.observation.tick,1);
  ok(hasTarget(alpha));
  ok(!hasTarget(beta));
  const snapshot = world.checkpoint();
  await Promise.all([a.remember(),bindActorMemory(world,{...binding,store:createObrainPerceptStore(db)}).remember()]);
  world.step();
  await a.remember();
  equal(db.nodes.length,4);

  const restored = await createWorld(lab,{snapshot});
  t.after(() => restored.dispose());
  const reopened = createObrainPerceptStore(database(JSON.parse(JSON.stringify(db.nodes))));
  const bind = options => bindActorMemory(restored,{...binding,...options,store:reopened});
  const events = await bind().recall();
  deepEqual(events.map(e => e.observation.tick),[1,0]);
  deepEqual(events[1],alpha);
  deepEqual(await bind().recall(1),[events[0]]);
  events[0].observation.visible.length=0;
  ok(hasTarget((await bind().recall(1))[0]));
  deepEqual(await bind({actorId:'beta'}).recall(),[beta]);
  deepEqual(await bind({sessionId:'run-2'}).recall(),[]);
  deepEqual(await bind({worldId:'forest'}).recall(),[]);
  equal(restored.tick,1);
});

test('reject misrouted, future, malformed, duplicate or unbounded reads',async t => {
  const world = await createWorld(lab);
  t.after(() => world.dispose());
  const rows = [];
  const store = {async append(row){rows.push(row)},async recent(){return rows}};
  const memory = bindActorMemory(world,{...binding,store});
  const event = await memory.remember();
  const [row] = rows;
  for (const bad of [
    {...row,source:'foreign'},
    {...row,tick:1},
    {...row,data:JSON.stringify({...event,id:'foreign'})},
    {...row,data:JSON.stringify({...event,observation:world.actor('beta').observe()})},
    {...row,data:JSON.stringify({...event,observation:{...event.observation,visible:[event.observation.self]}})},
    {...row,data:'x'.repeat(262145)},
  ]) {
    rows[0]=bad;
    await rejects(memory.recall());
  }
  rows[0]=row;
  rows.push(row);
  await rejects(memory.recall(),/order/);
  await rejects(memory.recall(1),/result/);
  for (const n of [0,33,.2,NaN]) await rejects(memory.recall(n),RangeError);
  throws(() => bindActorMemory(world,binding),/binding/);
  throws(() => bindActorMemory(world,{...binding,store,worldId:'fake/yard'}),/binding/);
  throws(() => bindActorMemory(world,{...binding,store,actorId:'target'}),/Unknown actor/);
  throws(() => createObrainPerceptStore(null),/Obrain/);
});

test('storage failure propagates, retry never duplicates nor overwrites a conflicting key',async t => {
  const world = await createWorld(lab);
  t.after(() => world.dispose());
  const db = database();
  const memory = bindActorMemory(world,{...binding,store:createObrainPerceptStore(db)});
  let commits=0;
  db.checkpoint=() => {if (++commits===1) throw new Error('write failed')};
  await rejects(memory.remember(),/write failed/);
  await memory.remember();
  equal(commits,2);
  equal(db.nodes.length,1);
  db.nodes[0]._data='other';
  await rejects(memory.remember(),/Conflicting/);
  equal(db.nodes[0]._data,'other');
  db.nodes[0]._uuid='wrong-key';
  await rejects(memory.recall(),/stored percept key/);
  db.execute=async () => {throw new Error('read failed')};
  await rejects(memory.recall(),/read failed/);
});
