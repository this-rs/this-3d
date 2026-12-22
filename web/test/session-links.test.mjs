// What a link loses, and what it costs to get it back: requests that follow
// the link against requests at a fixed delay, on the same draws; commands
// told again; receipts kept when they come too early; and how often a
// prediction has to be made again.
import {deepEqual, equal, ok, throws} from 'node:assert/strict';
import test from 'node:test';
import {createSessionClient, encodeMessage, recordInjections} from '@this-rs/3d/session';
import {bench, distance} from '../support/session-bench.mjs';
import {countingClient, follow} from '../support/link-bench.mjs';

const LINKS = {near: {latency: 0, jitter: 1}, usual: {latency: 2, jitter: 3}, far: {latency: 8, jitter: 4}, uneven: {latency: 1, jitter: 9}};
const SEEDS = [1, 2, 3, 4, 5, 6], FIXED = {retry: 4, patience: 3};
const mean = (rows, key) => rows.reduce((sum, row) => sum + row[key], 0) / rows.length;
async function over(link, loss, client, seeds = SEEDS) {
  const rows = [];
  for (const seed of seeds) rows.push(await follow({net: recordInjections({seed, ...link, loss, duplicate: .1}), lead: link.latency + link.jitter + 2, window: 48, client}));
  ok(rows.every(row => row.caughtUp), 'it catches up');
  return {perLost: mean(rows, 'perLost'), behind: mean(rows, 'behind'), late: mean(rows, 'late'), down: mean(rows, 'down'), roundTrip: mean(rows, 'roundTrip'), patience: mean(rows, 'patience')};
}

test('requests that follow the link cost a half to a tenth of those at a fixed delay where that delay was not made for it, and leave the client hardly further behind', async t => {
  const table = [];
  for (const loss of [.02, .12]) for (const [name, link] of Object.entries(LINKS)) {
    const [fixed, adapted] = [await over(link, loss, FIXED), await over(link, loss, {})];
    // Every message of a channel has the same fate in both, as far as both go.
    const there = 2 * link.latency + link.jitter;
    ok(Math.abs(adapted.roundTrip - there) < 2, `${name}: round trip of ${there} ticks, measured ${adapted.roundTrip}`);
    ok(adapted.perLost <= fixed.perLost * 1.02 && adapted.down <= fixed.down * 1.01, `${name} ${loss}: ${adapted.perLost} against ${fixed.perLost}`);
    ok(adapted.behind <= fixed.behind + 5.5, `${name} ${loss}: ${adapted.behind} ticks behind against ${fixed.behind}`);
    table.push({name, loss, resentPerLost: [+fixed.perLost.toFixed(2), +adapted.perLost.toFixed(2)], behind: [+fixed.behind.toFixed(1), +adapted.behind.toFixed(1)], late: [+fixed.late.toFixed(1), +adapted.late.toFixed(1)], roundTrip: +adapted.roundTrip.toFixed(1), patience: +adapted.patience.toFixed(1)});
  }
  const row = (name, loss) => table.find(each => each.name === name && each.loss === loss).resentPerLost;
  for (const [name, loss, least] of [['usual', .02, 1.8], ['far', .02, 5], ['uneven', .02, 9], ['far', .12, 1.8], ['uneven', .12, 1.8]]) {
    const [fixed, adapted] = row(name, loss);
    ok(fixed / adapted >= least, `${name} ${loss}: ${fixed} to ${adapted}`);
  }
  t.diagnostic(JSON.stringify(table));
});

test('receipts that come too early are kept, not asked for again; as many as was said and no more', async () => {
  // Nothing comes back for a while: the authority is far ahead when the first receipt is found again.
  const client = countingClient('alpha', 16), sent = [], receipt = tick => encodeMessage({k: 'rcpt', run: 'r', receipt: {tick, commands: []}});
  const session = createSessionClient({client, document: '5e'.repeat(32), window: 16, buffer: 40, send: bytes => sent.push(JSON.parse(new TextDecoder().decode(bytes)))});
  await session.receive(encodeMessage({k: 'welcome', run: 'r', tick: 0, first: 1, window: 16}), 0);
  for (let tick = 2; tick <= 60; tick++) await session.receive(receipt(tick), 0);
  deepEqual([client.confirmedTick, session.stats().seen, session.stats().kept], [0, 39, 24], 'sixteen look ahead, twenty-four more are kept');
  session.tick(1);
  deepEqual(sent.filter(({k}) => k === 'need').map(({from, to}) => [from, to]), [[1, 1]]);
  await session.receive(receipt(1), 3);
  deepEqual([client.confirmedTick, session.stats().kept, session.stats().seen], [40, 0, 0]);
  // Then the rest, a window at a time.
  session.tick(4); session.tick(5);
  deepEqual(sent.filter(({k}) => k === 'need').slice(1).map(({from, to}) => [from, to]), [[41, 56], [57, 60]]);
  for (const wrong of [{buffer: 8}, {buffer: 5000}, {repeats: 5}, {patience: -1}, {codec: 'xml'}]) throws(() => createSessionClient({client, document: '5e'.repeat(32), send() {}, ...wrong}));
});

test('a lost command told again with the next two is applied at its own tick; it is counted once', async t => {
  const link = {...LINKS.usual, loss: .12, duplicate: .1}, played = async repeats => {
    const rows = [];
    for (const seed of SEEDS) rows.push(await follow({net: recordInjections({seed, ...link}), lead: 9, window: 32, client: {repeats}}));
    return {missing: mean(rows.map(row => ({missing: 1 - (row.applied + row.repaired) / row.sent})), 'missing'), up: mean(rows, 'up'), repaired: mean(rows, 'repaired')};
  };
  const [once, thrice] = [await played(0), await played(2)];
  ok(once.missing > .11 && once.repaired === 0 && thrice.missing < .03 && thrice.repaired > 400, JSON.stringify([once, thrice]));
  t.diagnostic(JSON.stringify({once, thrice}));
});

test('what the others did last is what they do next: fewer predictions made again, and the others nearer to where they are', async t => {
  const clean = {seed: 5, latency: 2, jitter: 1, loss: .01}, stick = (actor, tick) => { const a = (actor === 'alpha' ? 1 : -1) * tick / 20; return [Math.cos(a) * .9, Math.sin(a) * .9]; };
  const play = async (others, moves) => {
    const run = await bench(t, {net: recordInjections(clean), predict: {others}, ...(moves ? {moves} : {})}), shown = {alpha: [], beta: []}, foe = {alpha: 'beta', beta: 'alpha'};
    let now = 0;
    for (; now < 300; now++) { await run.pump(now); for (const {actor, client} of run.peers) shown[actor][client.tick] = client.pose(foe[actor]).position; }
    for (; now < 330; now++) await run.pump(now, {inputs: false});
    for (; now < 400; now++) await run.pump(now, {inputs: false, steps: false});
    for (const {client, actor} of run.peers) { deepEqual(client.confirmedCheckpoint(), run.world.checkpoint()); deepEqual(client.pose(foe[actor]), run.world.pose(foe[actor])); }
    const off = run.peers.flatMap(({actor}) => shown[actor].slice(1, 300).map((position, k) => distance(position, run.truth[k + 1][foe[actor]])));
    const sum = key => run.peers.reduce((total, {client}) => total + client.stats()[key], 0);
    return {rollbacks: sum('rollbacks'), resimulated: sum('resimulated'), confirmed: sum('confirmed'), off: off.reduce((a, b) => a + b, 0) / off.length};
  };
  // Pads held for forty ticks and more.
  const [still, repeated] = [await play('still'), await play('repeat')];
  ok(repeated.rollbacks * 5 < still.rollbacks && repeated.resimulated * 5 < still.resimulated, JSON.stringify([still, repeated]));
  ok(repeated.off * 4 < still.off, `the others are ${repeated.off} m away from where they are, against ${still.off} m`);
  // A stick that turns all the time is never quite what it was: as many corrections, each of them much smaller.
  const [turning, followed] = [await play('still', stick), await play('repeat', stick)];
  ok(followed.off * 3 < turning.off, JSON.stringify([turning, followed]));
  t.diagnostic(JSON.stringify({pads: {still, repeated}, sticks: {still: turning, repeated: followed}}));
});
