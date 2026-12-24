// node parallel.mjs [--threads=1,2,4] [--ticks=1200]
//
// Worlds beside one another, each in a thread of its own: whether each is to the bit what it is alone, how much more they do
// together, and whether one that is stopped, or that throws, takes anything from the others. Prints JSON.
import {fork} from 'node:child_process';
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
// One clock for all the threads: `performance` begins anew in each of them.
const clock = () => Number(process.hrtime.bigint()) / 1e6;
// A world is run in a thread; or, to have something to hold that to, in a process of its own, which shares nothing with any other
// but the machine.
const thread = !isMainThread && workerData?.this3d === 'parallel' ? {data: workerData, hear: work => parentPort.once('message', work), say: told => parentPort.postMessage(told), leave: () => parentPort.close()} : null;
const apart = isMainThread && process.send && process.env.THIS_3D_APART ? {data: JSON.parse(process.env.THIS_3D_APART), hear: work => process.once('message', work), say: told => process.send(told), leave: () => process.disconnect()} : null;
if (thread ?? apart) {
  const {data, hear, say, leave} = thread ?? apart;
  const {seed, scale, ticks, warm, throwsAt, turns} = data, source = loadCorpus(scale, seed), walkers = source.simulation.actors.map(({id}) => id), world = await createWorld(source, {journalLimit: 0});
  const alone = () => world.step(walkers.map((id, k) => ({actor: id, observedAt: world.tick, move: [Math.cos(world.tick / 40 + k), Math.sin(world.tick / 40 + k)]})));
  // What worlds that had something in common would do, for a gate that has to see it: one at a time.
  const step = !turns ? alone : () => { while (Atomics.compareExchange(turns, 0, 0, 1)) Atomics.wait(turns, 0, 1); try { alone(); } finally { Atomics.store(turns, 0, 0); Atomics.notify(turns, 0); } };
  // Warm before it is said to be there: they are let go together, and none is still being compiled while another is measured.
  for (let k = 0; k < warm; k++) alone();
  const run = () => {
    const took = new Float64Array(ticks), from = clock();
    for (let k = 0; k < ticks; k++) {
      const since = performance.now(); step(); took[k] = performance.now() - since;
      if (k === ticks >> 1) say({half: true});
      if (k === throwsAt) throw new Error('a fault that nobody caught');
    }
    const to = clock(); took.sort();
    say({done: {digest: digest(world), tick: world.tick, from, to, p50: took[ticks >> 1], p95: took[Math.ceil(.95 * ticks) - 1]}}); world.dispose(); leave();
  };
  hear(run); say({ready: true});
}

const here = fileURLToPath(import.meta.url);
/** A world in its thread, or `free` in its process. It waits to be let go; `end` is what it says at the end, or `{error}`, or `{stopped}`. */
function open(data, free) {
  const thread = free ? fork(here, [], {execArgv: [], env: {...process.env, THIS_3D_APART: JSON.stringify(data)}}) : new Worker(here, {workerData: {this3d: 'parallel', ...data}}), said = {};
  const heard = {}; for (const name of ['ready', 'half']) said[name] = new Promise(done => { heard[name] = done; });
  said.end = new Promise(done => { thread.on('message', message => { for (const name of ['ready', 'half']) if (message[name]) heard[name](); if (message.done) done(message.done); }); thread.on('error', error => done({error: error.message})); thread.on('exit', () => done({stopped: true})); });
  return {...said, go: () => free ? thread.send('go') : thread.postMessage('go'), stop: () => free ? thread.kill() : thread.terminate()};
}
async function together(rows, free = false) {
  const worlds = rows.map(row => open(row, free)); await Promise.all(worlds.map(({ready}) => ready));
  for (const {go} of worlds) go();
  return {worlds, ends: Promise.all(worlds.map(({end}) => end))};
}

// How many of what each of them did were done in a second, from the first that began to the last that ended: one that waits while
// another goes on has not gone on.
const pace = told => 1000 * told.length / (Math.max(...told.map(({to}) => to)) - Math.min(...told.map(({from}) => from)));
/**
 * The same worlds alone and together, then four of which one is stopped and one throws, then as many as `cycles` that come and go;
 * without `cycles`, neither of the last two. With `queue` they wait for one another.
 */
export async function runParallel({threads = [1, 2, 4], ticks = 1200, warm = 240, scale = 4, cycles = 24, repeat = 3, queue = false} = {}) {
  const turns = queue ? new Int32Array(new SharedArrayBuffer(4)) : undefined, plain = seed => ({seed, scale, ticks, warm}), alone = new Map();
  for (let seed = 1; seed <= Math.max(cycles ? 4 : 1, ...threads); seed++) alone.set(seed, (await (await together([plain(seed)])).ends)[0]);
  const runs = {}, given = {}; let differs = 0;
  for (const many of threads) {
    const rounds = [];
    for (let k = 0; k < repeat; k++) {
      const rows = Array.from({length: many}, (_, k) => plain(k + 1)), told = await (await together(rows.map(row => ({...row, turns})))).ends;
      // The same worlds, each in a process of its own: what the machine gives so many of them that can have nothing in common. Its
      // processors, its caches and its memory are shared all the same, and how far that goes is another matter on each machine.
      const free = await (await together(rows, true)).ends;
      differs += [told, free].flatMap(list => list.filter(({digest}, k) => digest !== alone.get(k + 1).digest)).length;
      rounds.push({given: ticks * pace(free), ticksASecond: ticks * pace(told), p50: Math.max(...told.map(({p50}) => p50)), p95: Math.max(...told.map(({p95}) => p95))});
    }
    // The middle one of the rounds: a machine that others share is held up now and then.
    ({given: given[many], ...runs[many]} = Object.fromEntries(Object.keys(rounds[0]).map(key => [key, rounds.map(round => round[key]).sort((a, b) => a - b)[repeat >> 1]])));
  }
  // What a tick of one world takes of the clock, against what it takes when there is one: a half with two, had each a processor of its own.
  const share = Object.fromEntries(threads.map(many => [many, runs[threads[0]].ticksASecond / runs[many].ticksASecond]));
  // And how much more of it that is than they take in processes of their own.
  const beyond = Object.fromEntries(threads.map(many => [many, share[many] / (given[threads[0]] / given[many])]));
  if (!cycles) return {cores: cpus().length, ticks, differs, runs, share, beyond};
  const {worlds, ends} = await together([plain(1), {...plain(2), throwsAt: ticks >> 1}, plain(3), plain(4)]); await worlds[0].half; await worlds[0].stop();
  const told = await ends, others = told.slice(2).filter(({digest}, k) => digest !== alone.get(k + 3).digest).length;
  const resident = []; for (let k = 0; k < cycles; k++) { const {worlds: [world]} = await together([{...plain(1), warm: 0, ticks: 60}]); await world.half; await world.stop(); resident.push(process.memoryUsage().rss); }
  // A runtime gives memory back when it likes: the most that is held stops rising.
  const [first, last] = [resident.slice(0, cycles >> 1), resident.slice(cycles >> 1)].map(list => Math.max(...list));
  return {cores: cpus().length, ticks, differs, runs, share, beyond, stopped: told[0], threw: told[1], others, resident: last, swell: last / first};
}

if (isMainThread && !apart && process.argv[1] === here) {
  const told = name => process.argv.find(arg => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
  console.log(JSON.stringify(await runParallel({...(told('threads') ? {threads: told('threads').split(',').map(Number)} : {}), ...(told('ticks') ? {ticks: Number(told('ticks'))} : {})}), (_, value) => typeof value === 'number' && !Number.isInteger(value) ? Math.round(1000 * value) / 1000 : value, 1));
}
