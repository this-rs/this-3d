// node [--expose-gc] run.mjs [budget.json] [--profile=headless-…] [--axis=bodies,cells] [--ticks=600] [--rounds=3] [--fault=slow|kept|waiting]
//
// The headless side of the load budgets: every axis that has something to do without a picture, at one, two and four times, and
// what is left after twelve worlds that were opened and closed. Prints one JSON report. With a profile, exit code 1 when a limit
// is exceeded and 2 when it is not the machine that the profile names. With a budget in a file, the corpus of falling bodies alone is held to it, as it was before there were profiles.
import {readFileSync} from 'node:fs';
import {cpus, totalmem} from 'node:os';
import {createWorld} from '@this-rs/3d/world';
import {SCALES, corpusCounts, loadCorpus} from './corpus.mjs';
import {AXES, COUNT, openLoad} from './loads.mjs';
import {curveOf, gate, growth, judge, ledger, measureLoad, measureResidency, measureRun, middleOf, qualificationExit, written} from './measure.mjs';
import {runParallel} from './parallel.mjs';
import {PROFILES} from './profiles.mjs';

const args = process.argv.slice(2), told = name => args.find(arg => arg.startsWith(`--${name}=`))?.slice(name.length + 3), file = args.find(arg => !arg.startsWith('--')), collect = globalThis.gc, heap = collect ? () => { collect(); return process.memoryUsage().heapUsed; } : undefined;
const machine = {name: process.env.GITHUB_ACTIONS ? 'GitHub-hosted ' + (process.env.ImageOS ?? 'runner') : 'local', node: process.version, platform: process.platform + ' ' + process.arch, cpu: cpus()[0].model.trim(), cores: cpus().length, memoryGB: Math.round(totalmem() / 2 ** 30), gc: Boolean(collect)};

if (file) {
  const budget = JSON.parse(readFileSync(file, 'utf8')), rows = [];
  for (const scale of SCALES) {
    const source = loadCorpus(scale), book = ledger(createWorld), walkers = source.simulation.actors.map(actor => actor.id);
    const run = await measureRun({create: (...args) => book.create(...args), source, ticks: 600, warmup: 60, drive: (world, tick) => walkers.map((id, n) => world.actor(id).intent([Math.cos(tick / 40 + n), Math.sin(tick / 40 + n)].map(v => v * .99), world.tick))});
    const residency = await measureResidency({book, source, cycles: 8, ticks: 30, heap});
    rows.push({scale, counts: corpusCounts(source), run, residency, gate: gate({run, residency}, budget[scale] ?? budget)});
  }
  console.log(JSON.stringify({...machine, rows}, null, 1));
  process.exit(rows.some(row => row.gate.verdict === 'fail') ? 1 : 0);
}

const name = told('profile'), profile = name ? PROFILES[name] : null, fault = told('fault'), ticks = Number(told('ticks') ?? 600), rounds = Number(told('rounds') ?? 3), wanted = told('axis')?.split(',') ?? Object.keys(AXES).filter(axis => !AXES[axis].drawn);
if (name && profile?.kind !== 'headless') throw new Error('No headless profile ' + name + ': ' + Object.keys(PROFILES).join(', '));
const report = {...machine, ...(fault ? {fault} : {})}, turn = () => new Promise(done => setImmediate(done));
// The physics is compiled once for all: its first world is told apart.
{ const since = performance.now(); (await createWorld(loadCorpus(1))).dispose(); report.engine = {start: performance.now() - since}; }
// Each figure is the middle one of the rounds; what a runtime takes to compile, that of the first.
const seen = {};
for (let round = 0; round < rounds; round++) for (const axis of wanted) for (const scale of SCALES) ((seen[axis] ??= {})[scale] ??= []).push(await measureLoad({open: () => openLoad(axis, scale), ticks, warmup: round ? Math.min(120, ticks) : ticks, slow: fault === 'slow' ? 25 : 0, between: axis === 'cells' ? turn : undefined}));
for (const axis of wanted) report[axis] = Object.fromEntries(SCALES.map(scale => { const all = seen[axis][scale]; return [scale, {count: COUNT(axis, scale), ...middleOf(all), early: all[0].early, first: all[0].first, rounds: all.map(({tick}) => [tick.p50, tick.p95, tick.p99])}]; }));
{
  const book = ledger(createWorld), readings = [], resident = [];
  for (let k = 0; k < 12; k++) {
    const load = await openLoad('bodies', 1, {make: book.create});
    for (let tick = 0; tick < 30; tick++) load.tick();
    if (fault !== 'kept' || k % 3) load.dispose();
    readings.push(heap?.() ?? null); resident.push(process.memoryUsage().rss);
  }
  report.cycles = {count: readings.length, worlds: book.live, heapGrowth: growth(readings), residentGrowth: growth(resident)};
}
report.curve = curveOf(report, wanted);
report.memory = {resident: process.memoryUsage().rss};
// The same worlds, each in a thread of its own.
// A run of a few ticks is one that looks for something else: a round is enough.
if (wanted.includes('worlds')) report.parallel = await runParallel({ticks: 2 * ticks, repeat: ticks < 600 ? 1 : rounds, queue: fault === 'waiting'});
if (profile) report.verdict = judge(report, profile, {matches: profile.matches(machine)});
console.log(written(report));
if (profile) process.exitCode = qualificationExit([report.verdict], {qualify: true});
