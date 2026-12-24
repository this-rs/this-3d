// One scene from end to end (`examples/one-scene`), under Node and, when it is there, by a native program: held to what paper
// says, refused a batch, replayed from its journal and from a checkpoint, run beside others, and told apart from a run that is
// a thousandth of a push away. `scripts/one-scene-browser.mjs` has the pages.
import test from 'node:test';
import {deepEqual, equal, match, ok, rejects} from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {exportWorldJournal, replayWorldJournal} from '@this-rs/3d';
import {createWorld} from '@this-rs/3d/world';
import {firstDivergence} from '@this-rs/3d/world-inspect';
import {axes, pixel, tips, wrong} from '../examples/one-scene/by-hand.mjs';
import {files} from '../examples/one-scene/generate.mjs';
import {approve, frameOf, open, play, readBack, step, write} from '../examples/one-scene/run.mjs';
import {MOMENTS, REFUSED, TICKS, fixture, posed} from '../examples/one-scene/scene.mjs';
import {loadCorpus} from '../examples/load-budget/corpus.mjs';
import {ASIDE, judge, unpack} from '../examples/same-picture/witness.mjs';
import {reference} from '../scripts/support/stage.mjs';

const HOST = process.env.THIS_3D_NATIVE_HOST, near = name => new URL('../examples/one-scene/' + name, import.meta.url), bytes = new Uint8Array(readFileSync(near('bust.glb')));
const native = told => { const {status, stdout, stderr} = spawnSync(HOST, [], {input: JSON.stringify(told), encoding: 'utf8', maxBuffer: 2 ** 28}); equal(status, 0, stderr); return JSON.parse(stdout); };
/** A run of its own, whose world is still there. */
async function ran(t, told = fixture(), options) { const world = await open(told, await approve(bytes)); t.after(() => world.dispose()); return {world, told, ...play(world, told, options)}; }
const silent = frames => frames.map(({refused, ...frame}) => frame);
/** What a journal says was asked for, as a fixture says it. */
const asked = (journal, told) => ({...told, refusals: undefined, intents: journal.flatMap(({commands}) => commands.map(({actor, observedAt, move, jump}) => ({actor, tick: observedAt, move, ...(jump === undefined ? {} : {jump})}))),
  ...Object.fromEntries(['wrenches', 'spawns', 'despawns'].map(list => [list, journal.flatMap(receipt => (receipt[list] ?? []).map(({body, atTick, force, torque, position, rotation}) => Object.fromEntries(Object.entries({body, atTick, force, torque, position, rotation}).filter(([, value]) => value !== undefined))))]))});

test('axes, falls, contacts, births and rays come out as on paper', async t => {
  const told = await ran(t);
  deepEqual(wrong(told), []);
  // The paper would see it: a post turned the other way, a ball a millimetre lower, a batch that comes a tick late or is taken in part, a ray that meets something else.
  const seen = change => { const other = structuredClone({frames: told.frames, rays: told.rays}); change(other); return wrong(other).length; }, of = (frames, id) => frames.flatMap(({poses}) => poses.filter(pose => pose?.id === id));
  for (const [what, change] of Object.entries({
    turn: ({frames}) => of(frames, 'd-mast').forEach(({rotation}) => { rotation[1] = -rotation[1]; }), fall: ({frames}) => of(frames, 'e-ball').forEach(({position}) => { position[1] -= .001; }), rest: ({frames}) => of(frames, 'h-head').forEach(({position}) => { position[1] -= .005; }),
    late: ({frames}) => { frames[40].poses = structuredClone(frames[39].poses); }, part: ({frames}) => frames[110].poses.push({id: 'k-late', position: [0, 1, 0], rotation: [0, 0, 0, 1]}), quiet: ({frames}) => { delete frames[REFUSED].refused; }, ray: ({rays}) => { rays[0].hit.id = 'b-wall'; }, through: ({frames}) => of(frames, 'e-ball').slice(100).forEach(({position}) => { position[0] = 1.9; }),
  })) ok(seen(change) > 0, what);
});

test('what others read of the scene is what it is', async () => {
  for (const [name, expected] of Object.entries(await files())) ok(readFileSync(near(name)).equals(expected), name + ' is stale: run node examples/one-scene/generate.mjs');
  // And so are the scenes that every renderer draws.
  const {frames} = reference('same-picture-scenes.json'), moments = JSON.parse(readFileSync(near('moments.json'), 'utf8'));
  for (const {tick, poses} of moments) deepEqual(frames.find(({name}) => name === 'one-scene-' + tick).scene, JSON.parse(JSON.stringify(posed(fixture().world, poses))));
});

test('a batch that is refused leaves the tick, the journal and the checkpoint as they were', async t => {
  const told = await ran(t), [{tick, why, before, after}] = told.refusals;
  equal(told.refusals.length, 1); equal(tick, REFUSED); match(why, /spawn/); ok(before === after);
  const calm = fixture(); calm.spawns = calm.spawns.filter(({atTick}) => atTick !== REFUSED);
  const without = await ran(t, calm); equal(without.refusals.length, 0);
  equal(firstDivergence(silent(told.frames), without.frames), null); deepEqual(told.world.journal(), without.world.journal()); ok(JSON.stringify(told.world.checkpoint()) === JSON.stringify(without.world.checkpoint()));
});

test('its journal and its checkpoint give the same run again', async t => {
  const told = await ran(t), journal = told.world.journal(); equal(journal.length, TICKS);
  const again = await ran(t, asked(journal, told.told)); equal(firstDivergence(silent(told.frames), again.frames), null); deepEqual(again.world.journal(), journal);
  // As a file that anyone may keep, by the public way: the same receipts, and the same places at the end.
  const kept = JSON.stringify(exportWorldJournal(told.world)), replay = text => approve(bytes).then(assetCatalog => replayWorldJournal(told.told.world, JSON.parse(text), {assetCatalog}));
  const {report: {firstReceiptDifference, finalMatches, tick}} = await replay(kept); deepEqual([firstReceiptDifference, finalMatches, tick], [null, true, TICKS]);
  // One push that is not the one of that run, or a batch that was not taken: it is not that run.
  await rejects(replay(kept.replace('"torque":[300,0,0]', '"torque":[299,0,0]')), /diverged/); await rejects(replay(kept.replace(/,"spawns":\[[^\]]*\]/, '')), /diverged|stale|Unknown|Invalid/);
  // Half of it, written as text, and the other half from there, in a world that never saw the first.
  const half = await ran(t, fixture(), {until: 120}), world = await open(told.told, await approve(bytes), readBack(write(half.world.checkpoint()))); t.after(() => world.dispose());
  const rest = play(world, told.told); equal(rest.frames.length, 120); equal(firstDivergence([...half.frames, ...rest.frames], told.frames), null); deepEqual(rest.rays, told.rays);
});

test('it is the same beside worlds that ask a hundred times more', async t => {
  const told = await ran(t), {world: source} = told.told, world = await open(told.told, await approve(bytes)), beside = await Promise.all([1, 2].map(seed => createWorld(loadCorpus(4, seed), {journalLimit: 0})));
  t.after(() => { for (const one of [world, ...beside]) one.dispose(); });
  const frames = [];
  while (world.tick < TICKS) { const {receipt, refused} = step(world, told.told); frames.push(frameOf(world, source.scene.nodes, receipt, refused)); for (const other of beside) other.step(); }
  equal(firstDivergence(frames, told.frames), null);
});

test('two runs that part are told apart at the tick at which they do', async t => {
  const told = await ran(t), other = fixture(); other.wrenches[0].torque = [300.3, 0, 0];
  const parted = firstDivergence(told.frames, (await ran(t, other)).frames);
  equal(parted.tick, 121); match(parted.path, /^poses\[6\]/); equal(told.frames[120].poses[6].id, 'g-drum');
});

test('no scene is opened without the bytes that were approved', async () => {
  await rejects(open(fixture(), undefined), /catalog/); const other = bytes.slice(); other[other.length - 1] ^= 1;
  await rejects(approve(other), /hash/);
});

test('a native program says the same to the last bit, and draws it', {skip: !HOST && 'needs THIS_3D_NATIVE_HOST'}, async t => {
  const told = await ran(t), {trace, moments} = native(JSON.parse(readFileSync(near('native.json'), 'utf8')));
  deepEqual(wrong(trace), []); equal(firstDivergence(told.frames, trace.frames), null); equal(firstDivergence(told.rays, trace.rays), null); deepEqual(trace.refusals.map(({tick}) => tick), [REFUSED]);
  // And from what the World wrote down of its own run.
  const {fixture: whole, ...rest} = JSON.parse(readFileSync(near('native.json'), 'utf8')), {trace: again} = native({...rest, moments: [], fixture: asked(told.world.journal(), whole)});
  equal(firstDivergence(silent(told.frames), again.frames), null); equal(again.refusals, undefined);
  const {frames, unit} = reference('same-picture-tracer.json'), scenes = reference('same-picture-scenes.json'), size = [scenes.width, scenes.height];
  deepEqual(moments.map(({tick}) => tick), MOMENTS);
  for (const [k, {tick, picture}] of moments.entries()) {
    const traced = unpack(frames[scenes.frames.findIndex(({name}) => name === 'one-scene-' + tick)], unit ?? scenes.unit), limits = {strict: 1, edge: 1}, {beyond, stray} = judge(traced, picture, limits);
    deepEqual([beyond, stray], [[], []]); ok(axes(tick, picture, size).every(({held}) => held));
    const other = judge(traced, moments[(k + 1) % 3].picture, limits); ok(other.beyond.length + other.stray.length > ASIDE * size[0] * size[1], 'another tick is another picture');
  }
});

test('the paper knows where the camera sees the arrows', () => {
  // A centimetre under where it looks, and a metre to the right of that: 36 pixels high, 38 degrees, 6.96 m away.
  deepEqual(pixel([.1, .74, 0], [48, 36]), [24, 18]); deepEqual(pixel([1.1, .74, 0], [48, 36]), [24 + 7, 18]);
  deepEqual(tips(0).x.map(v => Math.round(1e6 * v) / 1e6), [-1.04, 1.5, .38]); deepEqual(tips(500), tips(120));
});
