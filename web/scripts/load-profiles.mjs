// The load budgets, held by a consumer that installed the package: packed, installed in an empty project, and run from there.
//
//   node scripts/load-profiles.mjs headless [--profile=headless-…]
//   node scripts/load-profiles.mjs web [blink] [gecko] [webkit] [--gpu] [--profile=web-…]
//   node scripts/load-profiles.mjs desktop [--profile=desktop-…]
//   … [--axis=bodies,cells|none] [--rounds=3] [--frames=300] [--fault=slow|kept|waiting] [--expect=fail] [--elsewhere] [--out=DIR] [--serve]
//
// `desktop` is an application of its own that shows the page in the view of its system: `examples/load-budget/shell`, on a Mac.
// Prints a report for each run, with the machine, the commit and what the profile says of it (`examples/load-budget/profiles.mjs`).
// Exit code 1 when a limit is exceeded, 2 when a figure is missing or the machine is not the one that the profile names;
// `--elsewhere` takes any machine, to look for a failure alone. `--fault` is what a gate has to see: `slow` waits 25 ms in one
// tick out of twelve, `kept` does not release what every other cycle opened, `waiting` has the worlds of a server take turns. With
// `--expect=fail`, 0 when that is what fails.
import {spawn, spawnSync} from 'node:child_process';
import {mkdirSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {judge, qualificationExit, readable, written} from '../examples/load-budget/measure.mjs';
import {PROFILES} from '../examples/load-budget/profiles.mjs';
import {machine, resident} from '../support/machine.mjs';
import {LEDGER, openConsumer, run} from './support/consumer.mjs';
import {openDisplay, openEngine} from './support/engines.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url)), [kind, ...rest] = process.argv.slice(2), told = name => rest.find(arg => arg.startsWith(`--${name}=`))?.slice(name.length + 3), hardware = rest.includes('--gpu');
if (!['headless', 'web', 'desktop'].includes(kind)) throw new Error('headless, web or desktop');
const profile = told('profile') ? PROFILES[told('profile')] : null, fault = told('fault'), out = told('out'), commit = spawnSync('git', ['rev-parse', 'HEAD'], {cwd: root, encoding: 'utf8'}).stdout.trim() || null;
if (told('profile') && profile?.kind !== kind) throw new Error(`${told('profile')} is no profile of ${kind}`);
const expected = told('expect') === 'fail', elsewhere = rest.includes('--elsewhere');
if (expected && (!profile || !['slow', 'kept', 'waiting'].includes(fault))) throw new Error('a failure that is expected is that of a profile and of a fault');

const consumer = openConsumer('load', {three: kind !== 'headless'}), {staging, project, installed} = consumer, page = consumer.path('web/examples/load-budget/index.html'), instrument = LEDGER, serve = heard => consumer.serve(page, heard);

const verdicts = [];
/** Says what came out, holds it to the profile and keeps it, every figure as it was. */
function close(report) {
  const here = {...machine(), platform: process.platform, arch: process.arch}, row = {kind, profile: told('profile') ?? null, commit, at: new Date().toISOString(), machine: here, ...(fault ? {fault} : {}), ...report};
  if (profile) { row.verdict = judge(row, profile, {matches: profile.matches({...here, engine: row.engine, drawnBy: row.drawnBy ?? null})}); verdicts.push(row.verdict); }
  console.log(readable(row));
  if (out) { mkdirSync(out, {recursive: true}); writeFileSync(join(out, `load-${kind}${kind === 'headless' ? '' : '-' + report.engine.split(' ')[0].toLowerCase()}.json`), written(row) + '\n'); }
}
const plan = {...(told('axis') ? {axes: told('axis') === 'none' ? [] : told('axis').split(',')} : {}), ...(told('rounds') ? {rounds: Number(told('rounds'))} : {}), ...(told('frames') ? {frames: Number(told('frames'))} : {}), ...(fault ? {fault: fault === 'slow' ? {slow: 25} : {kept: true}} : {}), ...(profile?.plan ?? {})};
/** Follows a page that runs the plan by itself, and what its processes hold meanwhile. */
async function follow(ask) {
  const memory = {};
  for (const until = Date.now() + 1.5e6; ;) {
    if (Date.now() > until) throw new Error('it takes too long');
    await new Promise(done => setTimeout(done, 500));
    const {under, outcome} = await ask();
    if (under) memory[under] = Math.max(memory[under] ?? 0, resident() ?? 0);
    if (outcome?.error) throw new Error(outcome.error);
    if (outcome) return {...outcome, resident: memory};
  }
}

try {
  if (kind === 'headless') {
    const text = run(process.execPath, ['--expose-gc', join(installed, 'web/examples/load-budget/run.mjs'), ...(fault ? ['--fault=' + fault] : []), ...['axis', 'rounds'].flatMap(name => told(name) ? [`--${name}=${told(name)}`] : [])], project);
    close(JSON.parse(text));
  } else if (rest.includes('--serve')) {
    const {origin} = await serve();
    console.log(origin + page);
    await new Promise(() => {});
  } else if (kind === 'desktop') {
    let last = {}; const {origin, close: stop} = await serve(row => { last = row; }), shell = join(staging, 'shell');
    run('swiftc', ['-O', '-o', shell, join(installed, 'web/examples/load-budget/shell/main.swift')], staging);
    const child = spawn(shell, [`${origin}${page}?ledger=${instrument}&to=/report&plan=${encodeURIComponent(JSON.stringify(plan))}`], {stdio: ['ignore', 'inherit', 'inherit']});
    try {
      const gone = new Promise((_, fail) => child.once('error', fail).once('exit', code => fail(new Error('the application ended with ' + code)))), {report, agent, drawnBy, resident: memory} = await Promise.race([gone, follow(async () => ({under: last.under, outcome: last.report || last.error ? last : null}))]);
      close({engine: 'WKWebView', agent, drawnBy, ...report, resident: memory, most: {resident: Math.max(...Object.values(memory)) || null}});
    } finally { child.removeAllListeners('exit'); child.kill(); stop(); }
  } else for (const engine of rest.filter(name => !name.startsWith('--')).length ? rest.filter(name => !name.startsWith('--')) : ['blink']) {
    const display = engine !== 'blink' && process.platform === 'linux' ? await openDisplay({width: 1400, height: 900}) : null, {origin, close: stop} = await serve();
    let browser;
    try {
      browser = await openEngine(engine, {env: display?.env, headless: engine === 'blink' && !hardware, gpu: hardware, width: 1340, height: 860, ...(engine === 'blink' ? {args: ['--js-flags=--expose-gc', '--enable-precise-memory-info']} : {})});
      await browser.goto(`${origin}${page}?ledger=${instrument}`);
      for (let k = 0; !await browser.evaluate(() => window.bench?.ready ?? false); k++) { if (k > 150) throw new Error('the page did not start'); await new Promise(done => setTimeout(done, 100)); }
      await browser.evaluate(options => window.bench.plan(options), plan);
      const {report, resident: memory} = await follow(() => browser.evaluate(() => ({under: window.under, outcome: window.outcome}))), drawnBy = await browser.evaluate(() => { const gl = document.querySelector('canvas').getContext('webgl2'), info = gl?.getExtension('WEBGL_debug_renderer_info'); return info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : null; });
      // And for real: another tab hides the page, where an engine tells its page so.
      await browser.evaluate(async ({warm = 120, width, height, quality}) => { await window.bench.open('bodies', 2, {width, height, quality}); await window.bench.steady(60, warm); window.bench.leave(); }, plan);
      await browser.away(4000);
      const away = await browser.evaluate(async () => { const told = await window.bench.back(); await window.bench.close(); return told; });
      close({engine: browser.version, drawnBy, ...report, away, resident: memory, most: {resident: Math.max(...Object.values(memory)) || null}});
    } finally { await browser?.close(); stop(); display?.close(); }
  }
} finally { consumer.remove(); }
for (const {profile, verdict, exceeded, missing, invalid} of verdicts) console.log([`${profile}: ${verdict}`, ...exceeded.map(({path, limit, value}) => `  ${path} ${Math.round(1000 * value) / 1000} > ${limit}`), ...missing.map(path => `  ${path} not measured`), ...invalid.map(path => `  ${path} invalid measurement`)].join('\n'));
const status = qualificationExit(verdicts, {qualify: !!profile, elsewhere, ...(expected ? {expectedFault: fault} : {})});
if (kind === 'web' && !status && !fault) console.log('Load of a page, which another tab hides meanwhile: OK');
process.exit(status);
