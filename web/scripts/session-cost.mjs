// What following an authority costs, on the machine that runs this, named in
// the report: to make a prediction again, to go through a published state, to
// tell everyone what lies around them, to write and read a receipt.
// `--budget` compares it with the thresholds written below before the run they
// judge: over one of them, the exit code is 1.
import {createPredictedClient} from '@this-rs/3d/prediction';
import {decodeMessage, encodeMessage, stateDigest} from '@this-rs/3d/session';
import {createWorld} from '@this-rs/3d/world';
import {crowd, field, wander} from '../support/crowd-bench.mjs';
import {durations, machine, rounded, timed} from '../support/machine.mjs';

// Median milliseconds, fixed on 2026-12-22 for the profile "GitHub-hosted ubuntu-latest, Node 24" before it ever ran
// this: about four times what a two-core virtual machine (Xeon at 2.1 GHz, Node 22) had taken.
const BUDGET = {2: {rollback: 8, keyframe: 3}, 16: {rollback: 16, keyframe: 10}, 64: {rollback: 50, keyframe: 24}, 128: {rollback: 105, keyframe: 36, views: 25}};
const LEAD = 8, rows = [];
// The first of them only warms the engine up, and is not told.
for (const [turn, walkers] of [16, 2, 16, 64, 128].entries()) {
  const source = field(walkers), actors = source.simulation.actors.map(({id}) => id), authority = await createWorld(source);
  const intents = world => actors.map((id, k) => world.actor(id).intent(wander(k, world.tick), world.tick));
  // The client stands still in its prediction and moves for the authority: every receipt makes it start again.
  const client = await createPredictedClient({createWorld, source, actor: 'a0'}), rollback = [], keyframe = [], tick = [];
  while (client.tick < LEAD) client.input([0, 0]);
  for (let k = 0; k < 45; k++) {
    const receipt = timed(tick, () => authority.step(intents(authority)));
    const started = performance.now();
    await client.receive(receipt);
    rollback.push(performance.now() - started);
    while (client.tick < receipt.tick + LEAD) client.input([0, 0]);
  }
  if (client.stats().rollbacks < 40 || client.status !== 'live') throw new Error('The prediction was not made again');
  for (let k = 0; k < 25; k++) {
    const started = performance.now(), state = authority.visible();
    await stateDigest(state);
    (await createWorld(source, {visible: state})).dispose();
    keyframe.push(performance.now() - started);
  }
  const receipt = authority.step(intents(authority)), codecs = {};
  for (const codec of ['json', 'compact']) {
    const write = [], read = [], options = {codec, maxReceiptBytes: 1 << 20}, message = {k: 'rcpt', run: 'r', receipt};
    for (let k = 0; k < 60; k++) { const bytes = timed(write, () => encodeMessage(message, options)); timed(read, () => decodeMessage(bytes, options)); codecs[codec] = {bytes: bytes.length}; }
    Object.assign(codecs[codec], {write: durations(write, 20).p50, read: durations(read, 20).p50});
  }
  const around = await crowd({document: source, views: true, ticks: 70});
  around.world.dispose(); client.dispose(); authority.dispose();
  if (turn) rows.push({walkers, bodies: walkers, tick: durations(tick), rollback: durations(rollback), keyframe: durations(keyframe), receipt: codecs, views: {...durations(around.spent), bytesEach: rounded(around.down / walkers)}});
}
console.log(JSON.stringify({profile: machine(), lead: LEAD, rows}, null, 1));
if (process.argv.includes('--budget')) {
  const over = rows.flatMap(row => Object.entries(BUDGET[row.walkers]).filter(([kind, most]) => row[kind].p50 > most).map(([kind, most]) => `${row.walkers} walkers: ${kind} ${row[kind].p50} ms, ${most} allowed`));
  if (over.length) { console.error('Session budget exceeded: ' + over.join('; ')); process.exit(1); }
  console.log('Session budget: OK');
}
