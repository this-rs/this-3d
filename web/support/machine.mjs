// What the cost scripts share: the machine that ran them, by name, and how a
// list of durations is told.
import {spawnSync} from 'node:child_process';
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
/**
 * The memory of the processes that this one started, a browser and its own among them, as the system counts it; null where it
 * cannot be known. A Mac starts what draws a page of WebKit itself: those that came after this process are counted as well.
 */
export function resident() {
  const {status, stdout} = spawnSync('ps', ['-axo', 'pid=,ppid=,rss=,etime=,comm='], {encoding: 'utf8'});
  if (status !== 0) return null;
  const seconds = age => age.split(/[-:]/).map(Number).reverse().reduce((sum, part, k) => sum + part * [1, 60, 3600, 86400][k], 0);
  const rows = stdout.trim().split('\n').map(line => /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/.exec(line)).filter(Boolean).map(([, pid, parent, kilobytes, age, name]) => ({pid: +pid, parent: +parent, bytes: 1024 * kilobytes, age: seconds(age), name})), ours = new Set([process.pid]);
  for (const {pid, age, name} of rows) if (/com\.apple\.WebKit\./.test(name) && age <= process.uptime() + 1) ours.add(pid);
  for (let grew = true; grew;) { grew = false; for (const {pid, parent} of rows) if (ours.has(parent) && !ours.has(pid)) { ours.add(pid); grew = true; } }
  return rows.filter(({pid, name}) => ours.has(pid) && pid !== process.pid && !/\bps$|Xvfb|driver/i.test(name)).reduce((sum, {bytes}) => sum + bytes, 0) || null;
}
