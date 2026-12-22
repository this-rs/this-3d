// Coming into a run already under way. The authority publishes the state
// anyone can read of its world and goes on from it itself: whoever enters by
// it runs the same world, and ends on the same checkpoint.
import {deepEqual, equal, notDeepEqual, ok, rejects, throws} from 'node:assert/strict';
import test from 'node:test';
import {createPredictedClient} from '@this-rs/3d/prediction';
import {createSessionClient, createSessionHost, decodeMessage, documentDigest, encodeMessage, recordInjections, stateDigest} from '@this-rs/3d/session';
import {createWorld} from '@this-rs/3d/world';
import {checkpointBytes} from '../support/checkpoint-size.mjs';
import {bench, distance, source, wire} from '../support/session-bench.mjs';

const rough = {seed: 0xbeef, latency: 2, jitter: 3, loss: .12, duplicate: .1};
const visibly = state => createWorld(source, {visible: state});

test('a client that comes in long after the first receipts are gone ends on the checkpoint of the authority, and so do those who were there', async t => {
  const run = await bench(t, {net: recordInjections(rough), joined: ['alpha'], keyframes: 40, host: {history: 64}, client: {repeats: 2}, lead: 8});
  let now = 0;
  for (; now < 500; now++) await run.pump(now);
  equal(run.host.firstRetained, 437);
  const beta = await run.join('beta'), alpha = run.peers[0];
  equal(beta.client.confirmedTick, 0);
  for (; now < 700; now++) {
    await run.pump(now);
    if (beta.client.confirmedTick > 0) ok(beta.client.confirmedTick >= 480, 'it never saw anything older than the state');
  }
  for (; now < 770; now++) await run.pump(now, {inputs: false});
  for (; now < 860; now++) await run.pump(now, {inputs: false, steps: false});
  deepEqual([run.host.tick, run.host.keyTick], [770, 760]);
  for (const peer of run.peers) {
    equal(peer.session.status, 'live');
    equal(peer.client.confirmedTick, 770);
    deepEqual(peer.client.confirmedCheckpoint(), run.world.checkpoint(), peer.actor);
    for (const id of ['alpha', 'beta', 'crate']) deepEqual(peer.client.pose(id), run.world.pose(id));
  }
  deepEqual([alpha.session.stats().adopted, beta.session.stats().adopted, alpha.client.stats().keyframes], [0, 1, 19]);
  ok(Math.max(...run.truth.slice(500).map(row => distance(row.beta, run.truth[500].beta))) > 1, 'and it played');
  // Its commands reached the run: they are in the receipts.
  const played = run.receipts.filter(row => row.commands.some(command => command.actor === 'beta')).length;
  ok(played > 150, 'ticks it played: ' + played);
  // The state is far less than what a checkpoint holds, and can be read.
  const state = run.world.visible(), text = encodeMessage({k: 'state', run: 'run-1', document: run.document, state}, {maxStateBytes: 1 << 20}),
    compact = encodeMessage({k: 'state', run: 'run-1', document: run.document, state}, {maxStateBytes: 1 << 20, codec: 'compact'});
  const checkpoint = checkpointBytes(run.world.checkpoint()).total;
  ok(text.length < 800 && compact.length < 300 && checkpoint > 10 * text.length, `${text.length} ${compact.length} ${checkpoint}`);
  t.diagnostic(JSON.stringify({played, state: text.length, compact: compact.length, checkpoint, entered: run.host.stats().entered, asked: beta.session.stats().requested}));
});

test('a lost state is sent again; without one, or with one older than the receipts, the way in stays shut', async t => {
  const document = await documentDigest(source), host = createSessionHost(await createWorld(source), {actors: ['alpha', 'beta'], run: 'r', document, window: 16, history: 32, resendsPerTick: 64, rebuild: visibly});
  t.after(() => host.world.dispose());
  for (let k = 0; k < 50; k++) host.step();
  const shut = await wire(t, host, {id: 'a', actor: 'alpha', document, window: 16});
  shut.session.tick(0); await shut.flush(0);
  deepEqual([shut.session.status, shut.session.reason], ['refused', 'evicted'], 'no state yet');
  shut.connection.close();
  deepEqual(await host.keyframe(), {tick: 50, digest: await stateDigest(host.world.visible()).then(async () => (await host.keyframe()).digest)}, 'one state a tick');
  equal(host.stats().keyframes, 1);
  for (let k = 0; k < 20; k++) host.step();
  const late = await wire(t, host, {id: 'b', actor: 'alpha', document, window: 16});
  late.session.tick(0);
  for (const bytes of late.up.splice(0)) late.connection.receive(bytes);
  deepEqual(late.down.map(bytes => decodeMessage(bytes).message.k), ['state', 'welcome']);
  late.down.shift();
  equal(await late.session.receive(late.down.shift(), 0), 'early', 'a welcome that leads nowhere');
  equal(late.session.status, 'connecting');
  for (let now = 1; now < 12; now++) { late.session.tick(now); await late.flush(now); }
  deepEqual([late.session.status, late.session.stats().hellos, late.client.confirmedTick], ['live', 2, 70]);
  deepEqual(late.client.confirmedCheckpoint(), host.world.checkpoint());
  late.connection.close();
  // The receipts that follow the state are no longer all there.
  for (let k = 0; k < 13; k++) host.step();
  equal(host.keyTick, 50); equal(host.firstRetained, 52);
  const older = await wire(t, host, {id: 'c', actor: 'alpha', document, window: 16});
  older.session.tick(0); await older.flush(0);
  deepEqual([older.session.status, older.session.reason], ['refused', 'evicted']);
  equal(older.client.confirmedTick, 0);
});

test('a state of another run, of another document, altered, or of another tick is not a way in', async t => {
  const document = await documentDigest(source), other = {...source, seed: 8};
  const authority = async (run, doc = source) => {
    const host = createSessionHost(await createWorld(doc), {actors: ['alpha', 'beta'], run, document: await documentDigest(doc), window: 16, history: 32, resendsPerTick: 64, rebuild: state => createWorld(doc, {visible: state})});
    t.after(() => host.world.dispose());
    for (let k = 0; k < 60; k++) { host.step(); if (k === 39) await host.keyframe(); }
    return host;
  };
  const host = await authority('run-1');
  /** A new client, the messages it is answered, one of them changed on the way. */
  const enter = async (change = message => message, target = host) => {
    const peer = await wire(t, target, {id: 'n' + Math.random(), actor: 'alpha', document, window: 16});
    let now = 0;
    for (; now < 8 && peer.session.status !== 'refused'; now++) {
      peer.session.tick(now);
      for (const bytes of peer.up.splice(0)) peer.connection.receive(bytes);
      for (const bytes of peer.down.splice(0)) { const message = change(structuredClone(decodeMessage(bytes).message)); if (message) await peer.session.receive(encodeMessage(message), now); }
    }
    peer.connection.close();
    return peer;
  };
  const straight = await enter();
  deepEqual([straight.session.status, straight.client.confirmedTick], ['live', 60]);
  deepEqual(straight.client.confirmedCheckpoint(), host.world.checkpoint());
  const onState = change => message => message.k === 'state' ? change(message) : message;
  const refused = async (change, reason, target) => {
    const peer = await enter(change, target);
    deepEqual([peer.session.status, peer.session.reason], ['refused', reason]);
    return peer;
  };
  // Another document: said by its digest, or found out by what it holds.
  equal((await refused(onState(message => ({...message, document: 'ab'.repeat(32)})), 'document')).client.confirmedTick, 0);
  equal((await refused(onState(message => { message.state.bodies[0].id = 'barrel'; return message; }), 'state')).client.confirmedTick, 0);
  equal((await refused(onState(message => { message.state.actors.pop(); return message; }), 'state')).client.confirmedTick, 0);
  equal((await refused(undefined, 'document', await authority('run-1', other))).client.confirmedTick, 0);
  // One millimetre, or another tick: well formed, and not what the authority went on from. Nothing is built on it.
  equal((await refused(onState(message => { message.state.bodies[0].position[0] += .001; return message; }), 'desynchronized')).client.confirmedTick, 40);
  equal((await refused(onState(message => { message.state.actors[0].fall = -.5; return message; }), 'desynchronized')).client.confirmedTick, 40);
  equal((await refused(onState(message => { message.state.tick = 44; return message; }), 'desynchronized')).client.confirmedTick, 44);
  // The authority does not say it went on from that state.
  equal((await refused(message => { if (message.k === 'rcpt') delete message.key; return message; }, 'desynchronized')).client.confirmedTick, 40);
  // One of another run, for a client that already follows one: not heard.
  const second = await authority('run-2'), young = createSessionHost(await createWorld(source), {actors: ['alpha', 'beta'], run: 'run-3', document});
  t.after(() => young.world.dispose());
  const peer = await wire(t, young, {id: 'y', actor: 'alpha', document});
  peer.session.tick(0); await peer.flush(0);
  const sent = [], guest = second.connect('g', {send: bytes => sent.push(bytes)});
  guest.receive(encodeMessage({k: 'hello', document, from: 0}));
  equal(decodeMessage(sent[0]).message.k, 'state');
  equal(await peer.session.receive(sent[0], 1), 'run');
  deepEqual([peer.session.status, peer.client.confirmedTick, peer.session.stats().foreignRun], ['live', 0, 1]);
  // And one that says it comes from the run it left is refused by the other.
  equal(guest.receive(encodeMessage({k: 'hello', document, from: 0, run: 'run-1'})), 'run');
});

test('those who follow the receipts go through a published state without a stop; one whose world does not read the same is told apart', async t => {
  const document = await documentDigest(source), first = await createWorld(source);
  const host = createSessionHost(first, {actors: ['alpha', 'beta'], run: 'r', document, rebuild: visibly});
  t.after(() => host.world.dispose());
  await rejects(createSessionHost(first, {actors: ['alpha'], run: 'q', document}).keyframe(), /cannot rebuild/);
  throws(() => createSessionHost(first, {actors: ['alpha'], run: 'q', document, rebuild: true}), TypeError);
  const alpha = await wire(t, host, {id: 'a', actor: 'alpha', document}), beta = await wire(t, host, {id: 'b', actor: 'beta', document});
  const turn = async (now, move) => {
    for (const peer of [alpha, beta]) { peer.session.tick(now); await peer.flush(now); while (peer.client.tick < now + 4 && peer.session.input(move)); await peer.flush(now); }
    host.step();
    for (const peer of [alpha, beta]) await peer.flush(now);
  };
  for (let now = 0; now < 30; now++) await turn(now, [.8, 0]);
  // Commands for the ticks ahead are waiting: they are not lost with the world they were meant for.
  const waiting = host.stats().input.queued;
  ok(waiting >= 6);
  const published = await host.keyframe();
  equal(published.tick, 30);
  equal(host.stats().input.queued, waiting);
  ok(host.world !== first); throws(() => first.pose('alpha'), /disposed/);
  for (let now = 30; now < 60; now++) await turn(now, [.8, 0]);
  deepEqual(host.world.journal().map(row => row.commands.length), Array(30).fill(2));
  for (const peer of [alpha, beta]) {
    deepEqual([peer.session.status, peer.client.confirmedTick, peer.client.stats().keyframes], ['live', 60, 1]);
    deepEqual(peer.client.confirmedCheckpoint(), host.world.checkpoint());
  }
  // A receipt that announces another state than the one read here ends the session.
  const client = await createPredictedClient({createWorld, source, actor: 'alpha'}), far = createSessionClient({client, document, send() {}});
  t.after(() => client.dispose());
  await far.receive(encodeMessage({k: 'welcome', run: 'z', tick: 0, first: 1, window: 32}), 0);
  const lone = await createWorld(source);
  t.after(() => lone.dispose());
  equal(await far.receive(encodeMessage({k: 'rcpt', run: 'z', receipt: lone.step([]), key: 'cd'.repeat(32)}), 0), 'receipt');
  deepEqual([far.status, far.reason, client.confirmedTick], ['refused', 'desynchronized', 0]);
  notDeepEqual(await stateDigest(lone.visible()), 'cd'.repeat(32));
});
