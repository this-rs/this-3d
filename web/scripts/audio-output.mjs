// A directed source played by a browser, and its level measured against the
// factor the sampler computed.
//
// Without argument: the sound that leaves each browser there is here, through
// the sound server of the system, recorded on its way to the speakers. Needs
// Xvfb, xdotool and pulseaudio. With `--render`: the same graph rendered by
// Chrome into memory, which needs nothing.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createServer} from 'node:http';
import {mkdtempSync, rmSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {sampleSpatialAudio} from '@this-rs/3d/spatial-audio';
import {engines, openDisplay, openEngine} from './support/engines.mjs';
import {RATE, openSound, record, soundReady} from './support/sound.mjs';

const root = fileURLToPath(new URL('..', import.meta.url)), fixture = '/test/fixtures/audio-output.html', TONE = 1000, LEVEL = .5;
const wait = ms => new Promise(done => setTimeout(done, ms));
const listener = {position: [0, 0, 0], forward: [0, 0, -1], up: [0, 1, 0]};
// A horn that points somewhere: full within 60°, a fifth of it beyond 180°.
const cone = {innerDegrees: 60, outerDegrees: 180, outerGain: .2};
const horn = (angle, distance, bearing = 0, more = {}) => {
  // `bearing` is where it stands, from straight ahead to the right; `angle`, how far it points away from the listener.
  const b = bearing * Math.PI / 180, position = [Math.sin(b) * distance, 0, -Math.cos(b) * distance], back = Math.atan2(-position[0], -position[2]) + angle * Math.PI / 180;
  return [listener, [{id: 'bell', position, forward: [Math.sin(back), 0, Math.cos(back)], cone, referenceDistance: 1, ...more}], {outputAvailable: true}];
};
const CASES = {
  'towards the listener, one metre': horn(0, 1), 'inside the inner cone': horn(25, 1), 'at its edge': horn(30, 1), 'between the cones, 45°': horn(45, 1), 'between, 60°': horn(60, 1), 'between, 75°': horn(75, 1),
  'at the edge of the outer cone': horn(90, 1), 'turned away': horn(180, 1), 'two metres': horn(0, 2), 'eight metres': horn(0, 8), 'four metres, 60°': horn(60, 4),
  'to the right': horn(0, 1, 90), 'to the left, 60° off': horn(60, 1, -90), 'ahead and to the right': horn(0, 1.5, 30), 'behind': horn(0, 1, 180), 'half as loud': horn(0, 1, 0, {gain: .5}), 'muted': horn(0, 1, 0, {muted: true}),
};
/** Amplitude of the tone in a recording, by projection on it under a window. */
function amplitude(samples) {
  let re = 0, im = 0, weight = 0;
  for (let k = 0; k < samples.length; k++) {
    const w = .5 - .5 * Math.cos(2 * Math.PI * (k + .5) / samples.length), phase = 2 * Math.PI * TONE * k / RATE;
    re += w * samples[k] * Math.cos(phase); im += w * samples[k] * Math.sin(phase); weight += w;
  }
  return 2 * Math.hypot(re, im) / weight;
}
/** The level of each side once it has stopped moving: on a loaded machine a sound arrives late, and may miss a beat. */
async function level(env) {
  const parts = samples => [0, 1, 2].map(k => amplitude(samples.subarray(k * samples.length / 3, (k + 1) * samples.length / 3)));
  let last = [];
  for (let k = 0; k < 25; k++) {
    const {left, right} = await record(env, .3), sides = [left, right], now = sides.map(side => amplitude(side));
    if (sides.every((side, at) => [...parts(side), last[at] ?? Infinity].every(value => Math.abs(value - now[at]) < 2e-4))) return now;
    last = now;
  }
  throw new Error('The level never settles: ' + last);
}
async function serve() {
  const server = createServer(async (req, res) => {
    const {pathname} = new URL(req.url, 'http://127.0.0.1');
    try {
      if (pathname !== fixture && !/^\/presentation\/(?:spatial-audio|audio-output)\.js$/.test(pathname)) throw new Error('not served');
      const bytes = await readFile(resolve(root, '.' + pathname));
      res.writeHead(200, {'Content-Type': pathname === fixture ? 'text/html' : 'text/javascript'}).end(bytes);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  return {url: `http://127.0.0.1:${server.address().port}${fixture}`, close: () => server.close()};
}
const ready = async browser => { for (let k = 0; (await browser.evaluate(() => document.getElementById('result').textContent)) !== 'ready'; k++) { if (k > 100) throw new Error('The page did not start'); await wait(100); } };
/** What came out against what the sampler said here, in Node. */
function judge(name, [from, sources, options], measured, within) {
  const [cue] = sampleSpatialAudio(from, sources, options), row = {name, directivity: cue.directivity, said: [cue.left, cue.right], heard: measured.map(value => value / LEVEL)};
  row.error = Math.max(...row.heard.map((value, side) => Math.abs(value - row.said[side])));
  assert.ok(row.error <= within, `${name}: ${row.heard} heard, ${row.said} said`);
  return row;
}
const told = rows => rows.map(({name, directivity, said, heard}) => `  ${name.padEnd(32)} factor ${(directivity ?? 1).toFixed(3)}  said ${said.map(v => v.toFixed(4))}  heard ${heard.map(v => v.toFixed(4))}`).join('\n');

async function play(engine) {
  const display = await openDisplay(), home = mkdtempSync(join(tmpdir(), 'this-3d-sound-')), env = {...display.env, HOME: home, XDG_RUNTIME_DIR: home, XDG_CONFIG_HOME: join(home, 'config'), PULSE_LATENCY_MSEC: '30'};
  const sound = openSound(env), server = await serve();
  let browser;
  try {
    await soundReady(env);
    browser = await openEngine(engine, {env, width: 900, height: 600, args: ['--autoplay-policy=no-user-gesture-required'], ignore: ['--mute-audio']});
    await browser.goto(server.url); await ready(browser);
    // A browser lets a page make a sound once someone has touched it.
    const xdotool = (...args) => execFileSync('xdotool', args, {env, encoding: 'utf8'}).trim();
    const place = await browser.evaluate(() => { const box = document.getElementById('start').getBoundingClientRect(); return {x: Math.round(window.screenX + (window.outerWidth - window.innerWidth) / 2 + box.x + box.width / 2), y: Math.round(window.screenY + window.outerHeight - window.innerHeight + box.y + box.height / 2)}; });
    xdotool('mousemove', String(place.x), String(place.y)); xdotool('click', '1');
    for (let k = 0; (await browser.evaluate(() => document.getElementById('result').textContent)) !== 'running'; k++) { if (k > 60) throw new Error(`${engine}: the sound did not start`); await wait(100); }
    const rows = [], silent = await (async () => { await wait(700); return record(env, .25); })();
    assert.ok(amplitude(silent.left) < 1e-4 && amplitude(silent.right) < 1e-4, 'silent until its first cue');
    for (const [name, args] of Object.entries(CASES)) {
      await browser.evaluate((...given) => window.hear(...given), ...args);
      await wait(350);
      rows.push(judge(name, args, await level(env), .004));
    }
    console.log(`${browser.version}, ${rows.length} places, largest difference ${Math.max(...rows.map(({error}) => error)).toExponential(1)} of full level\n${told(rows)}`);
    return browser.version;
  } finally { await browser?.close(); server.close(); sound.kill('SIGKILL'); display.close(); rmSync(home, {recursive: true, force: true}); }
}
async function render() {
  const server = await serve(), browser = await openEngine('blink', {headless: true});
  try {
    await browser.goto(server.url); await ready(browser);
    const rows = await browser.evaluate((...args) => window.render(...args), Object.values(CASES));
    const judged = rows.map(({sides}, k) => judge(Object.keys(CASES)[k], Object.values(CASES)[k], sides.map(side => amplitude(side)), 2e-4));
    // The tone itself moves by at most 2π·f·A/rate from one sample to the next; a level that glides adds next to nothing, one that jumps is heard.
    const own = 2 * Math.PI * TONE * LEVEL / RATE, [glided] = await browser.evaluate((...args) => window.render(...args), [CASES.muted]), [jumped] = await browser.evaluate((...args) => window.render(...args), [CASES.muted], {glide: 0});
    assert.ok(glided.step < own * 1.1 && jumped.step > own * 2, `a source that stops: steps of ${glided.step} gliding, ${jumped.step} not, ${own} for the tone alone`);
    // A sound of two channels is made one, for its place decides what each side hears; a source that is no longer told of is silent.
    const facing = CASES['towards the listener, one metre'], [folded] = await browser.evaluate((...args) => window.render(...args), [facing], {right: true}), [gone] = await browser.evaluate((...args) => window.render(...args), [facing], {gone: true});
    for (const side of folded.sides) assert.ok(Math.abs(amplitude(side) - LEVEL / 2 * Math.SQRT1_2) < 1e-4, 'one side of a sound of two channels: ' + amplitude(side));
    for (const side of gone.sides) assert.ok(amplitude(side) < 1e-6, 'a source without a cue: ' + amplitude(side));
    console.log(`${browser.version}, rendered, largest difference ${Math.max(...judged.map(({error}) => error)).toExponential(1)}\n${told(judged)}`);
  } finally { await browser.close(); server.close(); }
}
if (process.argv.includes('--render')) await render();
else {
  const wanted = process.argv.slice(2), here = engines(), done = [];
  for (const engine of wanted.length ? wanted : Object.keys(here).filter(name => here[name])) done.push(await play(engine));
  console.log('Heard: ' + done.join(', '));
}
console.log('Audio output: OK');
process.exit(0);
