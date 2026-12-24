// node parallel.mjs [--threads=1,2,4] [--ticks=1200]
//
// Worlds beside one another, each in a thread of its own: whether each is to the bit what it is alone, how much more they do
// together, and whether one that is stopped, or that throws, takes anything from the others. Prints JSON.
import {createHash} from 'node:crypto';
import {cpus} from 'node:os';
import {fileURLToPath} from 'node:url';
import {Worker, isMainThread, parentPort, workerData} from 'node:worker_threads';
import {createWorld} from '@this-rs/3d/world';
import {loadCorpus} from './corpus.mjs';

/** A checkpoint in a few letters: its bytes, then the rest of it. */
function digest(world) {
  const hash = createHash('sha256'), rest = JSON.stringify(world.checkpoint(), (_, value) => ArrayBuffer.isView(value) ? (hash.update(value), 0) : value);
  return hash.update(rest).digest('hex');
}
if (!isMainThread && workerData?.this3d === 'parallel') {
  const {seed, scale, ticks, warm, throwsAt} = workerData, source = loadCorpus(scale, seed), walkers = source.simulation.actors.map(({id}) => id), world = await createWorld(source, {journalLimit: 0});
  const step = () => world.step(walkers.map((id, k) => ({actor: id, observedAt: world.tick, move: [Math.cos(world.tick / 40 + k), Math.sin(world.tick / 40 + k)]})));
  const run = () => {
    for (let k = 0; k < warm; k++) step();
    const took = new Float64Array(ticks), begun = performance.now();
    for (let k = 0; k < ticks; k++) {
      const since = performance.now(); step(); took[k] = performance.now() - since;
      if (k === ticks >> 1) parentPort.postMessage({half: true});
      if (k === throwsAt) throw new Error('a fault that nobody caught');
    }
    const all = performance.now() - begun; took.sort();
    parentPort.postMessage({done: {digest: digest(world), tick: world.tick, all, p50: took[ticks >> 1], p95: took[Math.ceil(.95 * ticks) - 1]}}); world.dispose(); parentPort.close();
  };
  parentPort.once('message', run); parentPort.postMessage({ready: true});
}

const here = fileURLToPath(import.meta.url);
/** A world in its thread. It waits to be let go; `end` is what it says at the end, or `{error}`, or `{stopped}`. */
function open(data) {
  const thread = new Worker(here, {workerData: {this3d: 'parallel', ...data}}), said = {};
  const heard = {}; for (const name of ['ready', 'half']) said[name] = new Promise(done => { heard[name] = done; });
  said.end = new Promise(done => { thread.on('message', message => { for (const name of ['ready', 'half']) if (message[name]) heard[name](); if (message.done) done(message.done); }); thread.on('error', error => done({error: error.message})); thread.on('exit', () => done({stopped: true})); });
  return {...said, go: () => thread.postMessage('go'), stop: () => thread.terminate()};
}
async function together(rows) {
  const worlds = rows.map(open); await Promise.all(worlds.map(({ready}) => ready));
  for (const {go} of worlds) go();
  return {worlds, ends: Promise.all(worlds.map(({end}) => end))};
}

/** The same worlds alone and together, then four of which one is stopped and one throws, then as many as `cycles` that come and go. */
export async function runParallel({threads = [1, 2, 4], ticks = 1200, warm = 240, scale = 4, cycles = 24} = {}) {
  const plain = seed => ({seed, scale, ticks, warm}), alone = new Map();
  for (let seed = 1; seed <= Math.max(4, ...threads); seed++) alone.set(seed, (await (await together([plain(seed)])).ends)[0]);
  const runs = {}; let differs = 0;
  for (const many of threads) {
    const told = await (await together(Array.from({length: many}, (_, k) => plain(k + 1)))).ends;
    differs += told.filter(({digest}, k) => digest !== alone.get(k + 1).digest).length;
    runs[many] = {ticksASecond: told.reduce((sum, {all}) => sum + 1000 * ticks / all, 0), p50: Math.max(...told.map(({p50}) => p50)), p95: Math.max(...told.map(({p95}) => p95))};
  }
  // What a tick of one world takes of the clock, against what it takes when there is one: a half with two, had each a processor of its own.
  const share = Object.fromEntries(threads.map(many => [many, runs[threads[0]].ticksASecond / runs[many].ticksASecond]));
  const {worlds, ends} = await together([plain(1), {...plain(2), throwsAt: ticks >> 1}, plain(3), plain(4)]); await worlds[0].half; await worlds[0].stop();
  const told = await ends, others = told.slice(2).filter(({digest}, k) => digest !== alone.get(k + 3).digest).length;
  const resident = []; for (let k = 0; k < cycles; k++) { const {worlds: [world]} = await together([{...plain(1), warm: 0, ticks: 60}]); await world.half; await world.stop(); resident.push(process.memoryUsage().rss); }
  // A runtime gives memory back when it likes: the most that is held stops rising.
  const [first, last] = [resident.slice(0, cycles >> 1), resident.slice(cycles >> 1)].map(list => Math.max(...list));
  return {cores: cpus().length, ticks, differs, runs, share, stopped: told[0], threw: told[1], others, resident: last, swell: last / first};
}

if (isMainThread && process.argv[1] === here) {
  const told = name => process.argv.find(arg => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
  console.log(JSON.stringify(await runParallel({...(told('threads') ? {threads: told('threads').split(',').map(Number)} : {}), ...(told('ticks') ? {ticks: Number(told('ticks'))} : {})}), (_, value) => typeof value === 'number' && !Number.isInteger(value) ? Math.round(1000 * value) / 1000 : value, 1));
}
