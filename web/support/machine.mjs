// What the cost scripts share: the machine that ran them, by name, and how a
// list of durations is told.
import {cpus, totalmem} from 'node:os';

export const rounded = value => Math.round(value * 100) / 100;
export function machine() {
  const cpu = cpus();
  return {name: process.env.GITHUB_ACTIONS ? 'GitHub-hosted ' + (process.env.ImageOS ?? 'runner') : 'local',
    cpu: cpu[0].model.trim(), cores: cpu.length, memoryGB: rounded(totalmem() / 2 ** 30), node: process.version, commit: process.env.GITHUB_SHA ?? null};
}
const quantile = (values, q) => [...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(q * values.length))];
/** Median and 95th centile, in milliseconds. The first `warm` runs also compile: they are left out. */
export const durations = (values, warm = 5) => ({p50: rounded(quantile(values.slice(warm), .5)), p95: rounded(quantile(values.slice(warm), .95))});
/** Runs `work` and adds what it took to `into`. */
export function timed(into, work) {
  const started = performance.now(), result = work();
  into.push(performance.now() - started);
  return result;
}
