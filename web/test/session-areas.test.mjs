// Everyone is told what lies around them and nothing else, and what they are
// told is where it is: each view is compared with the authority at the tick
// it is of, over links that lose, repeat and disorder.
import {deepEqual, equal, ok, throws} from 'node:assert/strict';
import test from 'node:test';
import {createPredictedClient} from '@this-rs/3d/prediction';
import {createSessionClient, createSessionHost, createViewClient, decodeMessage, documentDigest, encodeMessage, recordInjections} from '@this-rs/3d/session';
import {createWorld} from '@this-rs/3d/world';
import {crowd, entitiesOf, field, wander} from '../support/crowd-bench.mjs';

const CELL = 8, REACH = 1, KEEP = .25;
const placed = (world, ids) => new Map(ids.flatMap(id => { const pose = world.pose(id); return pose ? [[id, {...pose, generation: world.rigidBodyReference(id)?.generation ?? 0}]] : []; }));
/** What must be told to someone standing at `[x, z]`, and what may be: worked out from every place there is. */
function around(places, [x, z], cell = CELL, reach = REACH, keep = KEEP) {
  const i = Math.floor(x / cell), j = Math.floor(z / cell), must = [], may = new Set();
  for (const [id, {position: [a, , b]}] of places) {
    if (Math.abs(Math.floor(a / cell) - i) <= reach && Math.abs(Math.floor(b / cell) - j) <= reach) must.push(id);
    const out = (v, k) => v < (k - reach - keep) * cell || v >= (k + reach + 1 + keep) * cell;
    if (!out(a, i) && !out(b, j)) may.add(id);
  }
  return {must: must.sort(), may};
}
/** A view against the places of its tick. */
function compare(view, places, at, what) {
  const {must, may} = around(places, at), told = new Map(view.map(row => [row.id, row]));
  for (const id of must) ok(told.has(id), `${what}: ${id} is near and not told`);
  for (const {id, position, rotation, generation} of view) {
    ok(may.has(id), `${what}: ${id} is told and does not concern it`);
    const there = places.get(id);
    ok(position.every((v, k) => Math.abs(v - there.position[k]) <= .0005 + 1e-9), `${what}: ${id} at ${position}, really at ${there.position}`);
    ok(rotation.every((v, k) => Math.abs(v - there.rotation[k]) <= .00005 + 1e-9), `${what}: ${id} turned ${rotation}, really ${there.rotation}`);
    equal(generation, there.generation, id);
  }
  return {told: view.length, extra: view.length - must.length};
}

test('over links that lose one message in eight, every view is where things are at its tick: all that is near, nothing that is far', async t => {
  const document = field(16, {spacing: 9}), ids = entitiesOf(document), history = new Map(), last = new Map(), tally = {views: 0, rows: 0, extra: 0, entered: 0, left: 0};
  const run = await crowd({document, views: true, ticks: 260, quiet: 40, net: recordInjections({seed: 17, latency: 1, jitter: 3, loss: .12, duplicate: .1}),
    keep: world => history.set(world.tick, placed(world, ids)),
    told({actor}, client) {
      const places = history.get(client.viewTick), view = client.entities(), at = places.get(actor).position, now = new Set(view.map(({id}) => id));
      const {told, extra} = compare(view, places, [at[0], at[2]], `${actor} at tick ${client.viewTick}`);
      tally.views++; tally.rows += told; tally.extra += extra;
      const before = last.get(actor) ?? new Set();
      tally.entered += [...now].filter(id => !before.has(id)).length; tally.left += [...before].filter(id => !now.has(id)).length;
      last.set(actor, now);
    }});
  t.after(() => run.world.dispose());
  // Things did come and go, and the walkers did walk.
  ok(tally.entered > 200 && tally.left > 100 && tally.extra > 100, JSON.stringify(tally));
  // At the end everyone has the present, whatever was lost on the way.
  for (const {actor, client} of run.peers) {
    const stats = client.stats();
    ok(run.tick - client.viewTick <= 8, `${actor} is ${run.tick - client.viewTick} ticks behind`);
    equal(client.status, 'live'); equal(stats.lacking + stats.malformed, 0, JSON.stringify(stats));
    ok(stats.applied > 200 && stats.held <= 64);
  }
  const moved = run.peers.map(({actor}) => Math.hypot(...history.get(1).get(actor).position.map((v, k) => v - history.get(260).get(actor).position[k])));
  ok(moved.filter(length => length > 2).length > 8, 'they were driven over the same links: ' + moved.map(v => v.toFixed(1)));
  t.diagnostic(JSON.stringify({...tally, perView: +(tally.rows / tally.views).toFixed(1), of: ids.length}));
});

test('what is told in all grows with the walkers, not with their square: 2, 16, 64 and 128 of them against everything to everyone', async t => {
  const table = [];
  for (const count of [2, 16, 64, 128]) {
    const row = {walkers: count};
    for (const [name, options] of [['everything', {views: false, codec: 'json'}], ['everythingCompact', {views: false}], ['around', {views: true, codec: 'json'}], ['aroundCompact', {views: true}]]) {
      const run = await crowd({document: field(count), ticks: 70, ...options});
      row[name] = Math.round(run.down); row[name + 'Up'] = Math.round(run.up);
      run.world.dispose();
    }
    table.push(row);
  }
  const at = count => table.find(({walkers}) => walkers === count);
  // Everything to everyone: the square. Around everyone: in proportion.
  ok(at(128).everythingCompact / at(16).everythingCompact > 55 && at(128).aroundCompact / at(16).aroundCompact < 11, JSON.stringify(table));
  ok(at(128).everythingCompact > 120 * at(128).aroundCompact && at(128).everything > 180 * at(128).around);
  ok(at(128).aroundCompact / 128 < 60, 'bytes to each at every tick');
  // Where all stand together, all concern all, and the areas gain nothing but the shorter rows.
  const packed = field(48, {spacing: 1, crates: 0}), [all, near] = [await crowd({document: packed, views: false, ticks: 40}), await crowd({document: packed, views: true, ticks: 40})];
  t.after(() => { all.world.dispose(); near.world.dispose(); });
  ok(near.peers.every(({client}) => client.entities().length === 48));
  ok(near.down < all.down && near.down > all.down / 12, `${near.down} ${all.down}`);
  t.diagnostic(JSON.stringify({table, together: {walkers: 48, everythingCompact: Math.round(all.down), aroundCompact: Math.round(near.down)}}));
});

test('what is born near appears with its life, what is retired is gone, and another life under the same name is somebody else', async t => {
  const document = field(2, {spacing: 40, crates: 1});
  document.scene.nodes.push({id: 'seed', position: [0, 60, 0], primitive: {kind: 'box', width: .5, height: .5, depth: .5}});
  document.simulation.bodies.push({id: 'seed', mode: 'dynamic', activation: 'host', shape: {kind: 'box', halfExtents: [.25, .25, .25]}});
  const digest = await documentDigest(document), world = await createWorld(document);
  t.after(() => world.dispose());
  const born = new Set(), host = createSessionHost(world, {actors: ['a0', 'a1'], run: 'r', document: digest, areas: {cell: 8, reach: 1}, entities: () => ['a0', 'a1', 'c0', ...born]});
  const heard = [], views = createViewClient({document: digest, send: bytes => link.receive(bytes)}), link = host.connect('v', {actor: 'a0', view: true, send: bytes => { heard.push(decodeMessage(bytes).message); inbox.push(bytes); }}), inbox = [];
  const turn = (now, options) => { views.tick(now); host.step(options); for (const bytes of inbox.splice(0)) views.receive(bytes, now); };
  let now = 0;
  turn(now++); turn(now++);
  const seen = () => views.entities().map(({id}) => id);
  deepEqual(seen(), ['a0', 'c0']);
  const [x, , z] = world.pose('a0').position, place = far => ({position: [x + far, 3, z + 2], rotation: [0, 0, 0, 1]});
  born.add('parcel'); born.add('far');
  turn(now++, {spawns: [{body: 'parcel', like: 'seed', atTick: world.tick, ...place(1)}, {body: 'far', like: 'seed', atTick: world.tick, ...place(30)}]});
  deepEqual(seen(), ['a0', 'c0', 'parcel']);
  const first = views.entity('parcel');
  equal(first.generation, world.rigidBodyReference('parcel').generation);
  turn(now++);
  ok(heard.at(-1).rows.length > 0 && heard.at(-1).rows.every(([who]) => typeof who === 'number'), 'told by how much it moved');
  // Retired and born again elsewhere in one tick: the same name, another life, told whole.
  turn(now++, {despawns: [{body: 'parcel', atTick: world.tick}]});
  deepEqual(seen(), ['a0', 'c0']);
  deepEqual(heard.at(-1).gone, [2]);
  turn(now++, {spawns: [{body: 'parcel', like: 'seed', atTick: world.tick, ...place(2)}]});
  const second = views.entity('parcel');
  ok(second.generation > first.generation);
  ok(heard.at(-1).rows.some(row => row[0] === 'parcel' && row[1] === second.generation));
  // A birth the viewer never heard of, over a life it still believes in.
  inbox.length = 0;
  host.step({despawns: [{body: 'parcel', atTick: world.tick}]});
  host.step({spawns: [{body: 'parcel', like: 'seed', atTick: world.tick, ...place(1.5)}]});
  inbox.splice(0, inbox.length - 1);
  for (const bytes of inbox.splice(0)) views.receive(bytes, now);
  equal(views.entity('parcel').generation, world.rigidBodyReference('parcel').generation);
  ok(Math.abs(views.entity('parcel').position[0] - world.pose('parcel').position[0]) < .001);
});

test('an observer looks where it likes; one who follows the receipts and one who follows the views share the same authority', async t => {
  const document = field(16, {spacing: 9}), digest = await documentDigest(document), ids = entitiesOf(document), world = await createWorld(document);
  t.after(() => world.dispose());
  const host = createSessionHost(world, {actors: ids.filter(id => id.startsWith('a')), run: 'r', document: digest, areas: {cell: CELL, reach: REACH, keep: KEEP}, entities: ids});
  const peer = (id, make, options) => { const inbox = [], client = make(bytes => link.receive(bytes)), link = host.connect(id, {...options, send: bytes => inbox.push(bytes)}); return {client, link, inbox, async turn(now) { for (const bytes of inbox.splice(0)) await client.receive(bytes, now); client.tick(now); }}; };
  const predicted = await createPredictedClient({createWorld, source: document, actor: 'a0'});
  t.after(() => predicted.dispose());
  const whole = peer('whole', send => createSessionClient({client: predicted, document: digest, send, codec: 'compact', maxReceiptBytes: 1 << 18}), {actor: 'a0'});
  const eye = peer('eye', send => createViewClient({document: digest, send}), {view: true}), walker = peer('walker', send => createViewClient({document: digest, send, codec: 'json'}), {actor: 'a5', view: true});
  for (let now = 0; now < 90; now++) {
    await whole.turn(now); await eye.turn(now); await walker.turn(now);
    if (now === 10) { equal(eye.client.viewTick, -1, 'it has not said where it looks'); eye.link.look([12, -12]); }
    if (now === 50) eye.link.look([-14, 14]);
    while (whole.client.status === 'live' && predicted.tick < host.tick + 3 && whole.client.input(wander(0, predicted.tick)));
    if (walker.client.status === 'live') walker.client.command({actor: 'a5', tick: host.tick + 2, move: wander(5, host.tick)});
    host.step();
    const places = placed(world, ids);
    await eye.turn(now); await walker.turn(now);
    if (now > 10) compare(eye.client.entities(), places, now < 50 ? [12, -12] : [-14, 14], 'eye at tick ' + world.tick);
    if (now > 2) { const [x, , z] = places.get('a5').position; compare(walker.client.entities(), places, [x, z], 'walker at tick ' + world.tick); }
  }
  for (let now = 90; now < 94; now++) await whole.turn(now);
  deepEqual(predicted.confirmedCheckpoint(), world.checkpoint());
  ok(world.pose('a5').position.some((v, k) => Math.abs(v - document.scene.nodes[5].position[k]) > 1), 'the walker walked');
  // No place, no actor: neither. And no viewer without areas.
  for (const wrong of [[1], [1, NaN], 'here']) throws(() => eye.link.look(wrong), TypeError);
  throws(() => whole.link.look([0, 0]), TypeError);
  const bare = createSessionHost(world, {actors: ['a0'], run: 'q', document: digest});
  throws(() => bare.connect('v', {view: true, send() {}}), /no areas/);
  for (const wrong of [{areas: {}}, {entities: ids}, {areas: {cell: 0}, entities: ids}, {areas: {reach: 9}, entities: ids}, {areas: {keep: 2}, entities: ids}, {areas: {kept: 1}, entities: ids}]) throws(() => createSessionHost(world, {actors: ['a0'], run: 'q', document: digest, ...wrong}));
});

test('a viewer that lies about what it saw gets no more than it was sent; views that hold together with nothing are not believed', async t => {
  const document = field(4, {spacing: 6}), digest = await documentDigest(document), world = await createWorld(document);
  t.after(() => world.dispose());
  const host = createSessionHost(world, {actors: ['a0', 'a1', 'a2', 'a3'], run: 'r', document: digest, areas: {}, entities: entitiesOf(document)}), sent = [];
  const link = host.connect('v', {actor: 'a0', view: true, send: bytes => sent.push(decodeMessage(bytes).message)}), say = message => link.receive(encodeMessage(message, {codec: 'compact'}));
  equal(say({k: 'seen', run: 'r', tick: 0}), 'unwelcomed');
  equal(say({k: 'hello', document: digest, from: 0}), 'welcome');
  for (let k = 0; k < 5; k++) host.step();
  deepEqual(sent.slice(1).map(({base}) => base), Array(5).fill(undefined), 'whole, until it says it has one');
  equal(say({k: 'seen', run: 'r', tick: 40}), 'ignored', 'a tick to come');
  equal(say({k: 'seen', run: 'r', tick: 4}), 'seen'); equal(say({k: 'seen', run: 'r', tick: 2}), 'ignored', 'never backwards');
  equal(say({k: 'need', run: 'r', from: 1, to: 5}), 'ignored', 'receipts are not for it');
  equal(say({k: 'cmd', run: 'r', command: {actor: 'a1', tick: 9, move: [1, 0]}}), 'foreign');
  host.step();
  deepEqual([sent.at(-1).base, sent.at(-1).rows.length < sent[1].rows.length], [4, true]);
  // It stops answering: when the rows of what it had are gone, it is told everything again.
  for (let k = 0; k < 64; k++) host.step();
  equal(sent.at(-1).base, undefined);
  // The other side.
  const answers = [], client = createViewClient({document: digest, send: bytes => answers.push(decodeMessage(bytes).message)}), hear = message => client.receive(encodeMessage({run: 'r', ...message}, {codec: 'compact'}), 0);
  equal(hear({k: 'view', tick: 1, rows: []}), 'run', 'before the welcome');
  equal(hear({k: 'welcome', tick: 0, first: 1, window: 32}), 'welcome');
  equal(hear({k: 'view', tick: 3, rows: [['a', 0, 1000, 0, 0], ['b', 2, 0, 0, 0, 0, 3827, 0, 9239]]}), 'view');
  equal(hear({k: 'view', tick: 5, base: 4, rows: []}), 'lacking');
  equal(hear({k: 'view', tick: 5, base: 3, rows: [[2, 1, 1, 1]]}), 'malformed', 'a rank there is not');
  equal(hear({k: 'view', tick: 5, base: 3, rows: [], gone: [2]}), 'malformed');
  equal(hear({k: 'view', tick: 5, base: 3, rows: [[1, 500, 0, -250, 0, -3827, 0, 761]], gone: [0]}), 'view');
  deepEqual(client.entities(), [{id: 'b', generation: 2, position: [.5, 0, -.25], rotation: [0, 0, 0, 1]}]);
  equal(hear({k: 'view', tick: 5, base: 3, rows: []}), 'late'); equal(hear({k: 'rcpt', receipt: {tick: 1, commands: []}}), 'malformed');
  equal(hear({k: 'view', tick: 6, run: 'other', rows: []}), 'run');
  deepEqual([client.viewTick, client.entity('a'), answers.map(({k, tick}) => [k, tick])], [5, undefined, [['seen', 3], ['seen', 5]]]);
  for (const wrong of [{k: 'view', tick: 7, rows: [['', 0, 1, 1, 1]]}, {k: 'view', tick: 7, rows: [['a', 0, 1, 1]]}, {k: 'view', tick: 7, base: 8, rows: []}, {k: 'view', tick: 7, rows: [['a', 0, 1, .5, 1]]}]) throws(() => hear(wrong), TypeError);
  equal(client.receive(encodeMessage({k: 'refuse', reason: 'run'}), 0), 'refused');
  deepEqual([client.status, client.reason, hear({k: 'view', tick: 9, rows: []})], ['refused', 'run', 'refused']);
});
