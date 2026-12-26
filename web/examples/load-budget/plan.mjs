// All that a profile asks of a page, one thing after the other: every axis at one, two and four times, three rounds of it, of
// which each figure is the middle one; then one load that is asked too much, sleeps and loses its context, then the same one opened and closed until nothing should grow any more.
import {SCALES} from './corpus.mjs';
import {AXES, COUNT, openLoad} from './loads.mjs';
import {curveOf, growth, middleOf} from './measure.mjs';

/** `bench` is what the page offers; `tell` hears of what is under way. */
export async function runPlan(bench, {axes = Object.keys(AXES), scales = SCALES, rounds = 3, frames = 300, warm = 240, width = 1280, height = 720, quality = 'standard', fault = {}, trouble = {}, cycles = 10} = {}, tell = () => {}) {
  const report = {size: [width, height], quality}, asked = {width, height, quality, fault};
  const seen = {};
  for (let round = 0; round < rounds; round++) for (const axis of axes) for (const scale of scales) {
    tell(`${axis} ${scale}`);
    const {start, picture} = await bench.open(axis, scale, asked);
    // The very first opening is that of a browser that has just started, with what the browser takes by itself told beside it.
    report.cold ??= {context: bench.context ?? null, start, picture};
    // What a page runs often is compiled during the first round.
    const {early, interval, tick, submit, work, graphics, held} = await bench.steady(frames, round ? Math.min(60, warm) : warm);
    const {queued} = await bench.close();
    ((seen[axis] ??= {})[scale] ??= []).push({count: COUNT(axis, scale), start, picture, ...(round ? {} : {early}), interval, tick, submit, work, graphics, queued, held});
  }
  for (const axis of axes) report[axis] = Object.fromEntries(scales.map(scale => { const all = seen[axis][scale], {early, ...first} = all[0]; return [scale, {...middleOf([first, ...all.slice(1)]), early, rounds: all.map(({work, tick}) => [tick.p95, work.p95, work.p99])}]; }));
  report.curve = curveOf(report, axes);
  if (trouble) {
    const {axis = 'bodies', scale = 2, stall = 60, stalled = 45, asleep = 4000, sleeps = 3, lost = 600, quiet = 180, seen} = trouble;
    tell('trouble');
    await bench.open(axis, scale, asked);
    const calm = await bench.steady(quiet, warm);
    report.trouble = {axis, scale, calm: {interval: calm.interval, work: calm.work}};
    tell('overload'); const over = report.trouble.overload = await bench.overload(stall, stalled, calm, seen);
    // A frame that never comes back in time is told as such, and exceeds any limit.
    if (over.frames < 0) over.frames = 1e9;
    // One frame a sleep: what it takes is the middle one of three, and what has to hold every time is told at its worst.
    tell('sleep'); const slept = []; for (let k = 0; k < sleeps; k++) slept.push(await bench.sleep(asleep, seen));
    const worst = name => Math.max(...slept.map(row => row[name]));
    report.trouble.sleep = {...middleOf(slept), first: worst('first'), rush: worst('rush'), each: slept.map(({work}) => work)};
    tell('lost'); report.trouble.context = await bench.lose(lost, seen);
    // Whatever was asked of the page, the world is that of one that was stepped as many times with nobody looking.
    const {tick, checkpoint} = bench.world(), twin = await openLoad(axis, scale);
    while (twin.world.tick < tick) twin.tick();
    report.trouble.world = {ticks: tick, differs: Number(JSON.stringify(twin.world.checkpoint()) !== checkpoint)};
    twin.dispose(); await bench.close();
  }
  if (cycles) {
    tell('cycles');
    const rows = await bench.cycle('bodies', 1, cycles, asked), last = rows.at(-1), each = read => { const list = rows.map(read); return list.every(Number.isFinite) ? growth(list) : null; };
    report.cycles = {count: cycles, worlds: last.worlds, heapGrowth: each(({heap}) => heap ?? NaN), wasmGrowth: each(({wasm}) => wasm),
      ...(last.gl ? {objectsGrowth: each(({gl: {buffers, textures, programs, vertexArrays}}) => buffers + textures + programs + vertexArrays), bufferGrowth: each(({gl: {bufferBytes}}) => bufferBytes), left: last.gl} : {})};
  }
  return report;
}
