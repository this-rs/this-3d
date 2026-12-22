// What it costs to capture and restore a world, on the machine that runs this,
// named in the report. `--budget` compares it with the thresholds written
// below before the run they judge: over one of them, the exit code is 1.
import {cpus, totalmem} from 'node:os';
import {createWorld} from '@this-rs/3d/world';
import {crowd, settled} from '../support/checkpoint-anatomy.mjs';
import {checkpointBytes} from '../support/checkpoint-size.mjs';

// Median milliseconds, fixed on 2026-12-22 for the profile "GitHub-hosted
// ubuntu-latest, Node 24" before it ever ran this: about five times what a
// two-core virtual machine (Xeon at 2.1 GHz, Node 22) had taken.
const BUDGET = {2: {capture: 1, restore: 2}, 101: {capture: 3, restore: 15}, 256: {capture: 5, restore: 20}};
const quantile = (values, q) => [...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(q * values.length))];
const rounded = value => Math.round(value * 100) / 100;

const cpu = cpus(), profile = {name: process.env.GITHUB_ACTIONS ? 'GitHub-hosted ' + (process.env.ImageOS ?? 'runner') : 'local',
  cpu: cpu[0].model.trim(), cores: cpu.length, memoryGB: rounded(totalmem() / 2 ** 30), node: process.version, commit: process.env.GITHUB_SHA ?? null};
const rows = [];
for (const bodies of [2, 101, 256]) {
  const source = crowd(bodies - 1, {host: true}), world = await settled(source);
  const capture = [], restore = [], tick = [], after = [];
  const checkpoint = world.checkpoint(), {binary, json} = checkpointBytes(checkpoint);
  for (let k = 0; k < 45; k++) {
    let started = performance.now();
    const saved = world.checkpoint();
    capture.push(performance.now() - started);
    started = performance.now();
    const twin = await createWorld(source, {snapshot: saved});
    restore.push(performance.now() - started);
    started = performance.now();
    twin.step();
    after.push(performance.now() - started);
    twin.dispose();
  }
  for (let k = 0; k < 120; k++) { const started = performance.now(); world.step(); tick.push(performance.now() - started); }
  world.dispose();
  // The first runs also compile: they are left out of the figures.
  const of = values => ({p50: rounded(quantile(values.slice(5), .5)), p95: rounded(quantile(values.slice(5), .95))});
  rows.push({bodies, bytes: {binary, json}, tick: of(tick), capture: of(capture), restore: of(restore), firstTickAfter: of(after)});
}
console.log(JSON.stringify({profile, rows}, null, 1));
if (process.argv.includes('--budget')) {
  const over = rows.flatMap(row => ['capture', 'restore'].filter(kind => row[kind].p50 > BUDGET[row.bodies][kind]).map(kind => `${row.bodies} bodies: ${kind} ${row[kind].p50} ms, ${BUDGET[row.bodies][kind]} allowed`));
  if (over.length) { console.error('Checkpoint budget exceeded: ' + over.join('; ')); process.exit(1); }
  console.log('Checkpoint budget: OK');
}
