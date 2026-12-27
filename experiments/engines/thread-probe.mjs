// Probe only: where the time of the page's own thread goes while one walks among pictures. The same field, engine and walk as
// `plots.mjs`, with a profile of the thread taken over the walk.
import {build} from 'esbuild';
import {createReadStream, statSync, writeFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from '../../web/node_modules/playwright-core/index.mjs';
import {engines} from '../../web/scripts/support/engines.mjs';

const root = fileURLToPath(new URL('.', import.meta.url)), folder = resolve(process.env.PLOTS ?? resolve(root, 'plots'));
const width = Number(process.env.WIDE ?? 1920), height = Number(process.env.HIGH ?? 1080), frames = Number(process.env.FRAMES ?? 120), soft = process.env.SOFT === '1';
await build({stdin: {resolveDir: root, contents: `
import {open} from './plots-this-3d.js';
import {lights} from './plots.js';
import {aside} from './support.js';
const load = async (folder, many) => {
  const plot = await (await fetch(folder + 'plot.json')).json(), {wide} = plot;
  const across = Math.ceil(Math.sqrt(many)), place = k => (k - (across - 1) / 2) * (wide - 0.01);
  return {...plot, folder, across, places: Array.from({length: many}, (_, k) => [place(k % across), 0, place(Math.floor(k / across))])};
};
let spent = 0;
const real = GPUBuffer.prototype.mapAsync;
GPUBuffer.prototype.mapAsync = function (...how) {
  const own = real.apply(this, how);
  return {then: (good, bad) => own.then(value => { const began = performance.now(); try { return good?.(value); } finally { spent += performance.now() - began; } }, bad)};
};
const next = () => new Promise(requestAnimationFrame);
// What this thread spends in the calls to the graphics processor, one kind at a time, in the frame at hand.
let part = {};
const wrap = (proto, name) => { const real = proto[name]; proto[name] = function (...how) { const began = performance.now(); try { return real.apply(this, how); } finally { part[name] = (part[name] ?? 0) + performance.now() - began; part[name + ' calls'] = (part[name + ' calls'] ?? 0) + 1; } }; };
for (const name of ['submit', 'writeBuffer']) wrap(GPUQueue.prototype, name);
for (const name of ['copyBufferToTexture', 'copyBufferToBuffer', 'beginComputePass', 'beginRenderPass', 'finish', 'clearBuffer']) wrap(GPUCommandEncoder.prototype, name);
let own, look;
window.setup = async ({width, height, soft}) => {
  const canvas = Object.assign(document.createElement('canvas'), {width, height});
  document.body.replaceChildren(canvas);
  if (soft) aside(canvas);
  const field = await load('/plots/', 64), half = field.across * field.wide / 2;
  look = share => {
    const x = (1.7 * share - 0.85) * half, z = Math.sin(3 * share) * 0.6 * half - 0.2 * half;
    const a = [(1.7 * (share + 0.02) - 0.85) * half, Math.sin(3 * (share + 0.02)) * 0.6 * half - 0.2 * half];
    const to = [a[0] - x, a[1] - z], long = Math.hypot(...to);
    return {eye: [x, 1.9, z], at: [x + 8 * to[0] / long, 0.4, z + 8 * to[1] / long]};
  };
  own = await open(canvas, field, {side: 8192, lights});
  const from = performance.now();
  do { own.draw(look(0.2)); await own.done(); } while (!await own.whole() && performance.now() - from < 200000);
  return performance.now() - from;
};
window.walk = async ({frames}) => {
  const times = [], waits = [], parts = [];
  spent = 0;
  for (let k = 0; k < frames; k++) {
    part = {};
    const at = performance.now();
    own.draw(look(0.2 + k / 480));
    const drawn = performance.now() - at;
    times.push(drawn + spent);
    parts.push({...part, draw: drawn, back: spent, all: drawn + spent});
    spent = 0;
    const began = performance.now();
    await own.done();
    waits.push(performance.now() - began);
    await next();
  }
  return {times, waits, parts, told: await own.told()};
};
`}, bundle: true, format: 'esm', outfile: resolve(root, 'build/thread-page.js'), logLevel: 'error'});
const types = {js: 'text/javascript', json: 'application/json'};
const server = createServer((req, res) => {
  const {pathname} = new URL(req.url, 'http://127.0.0.1');
  if (pathname === '/') { res.writeHead(200, {'Content-Type': 'text/html', 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp'}).end('<!doctype html><meta charset="utf-8"><title>Thread</title><body style="margin:0"><script type="module" src="/build/thread-page.js"></script>'); return; }
  const path = /^\/plots\/[\w.-]+$/.test(pathname) ? resolve(folder, pathname.slice(7)) : /^\/build\/[\w.-]+$/.test(pathname) ? resolve(root, '.' + pathname) : null;
  try {
    const long = statSync(path).size, head = {'Content-Type': types[path.split('.').pop()] ?? 'application/octet-stream', 'Cache-Control': 'no-store', 'Cross-Origin-Resource-Policy': 'same-origin'};
    const [, from, to] = /^bytes=(\d+)-(\d+)$/.exec(req.headers.range ?? '')?.map(Number) ?? [];
    if (from === undefined) res.writeHead(200, {...head, 'Content-Length': long});
    else res.writeHead(206, {...head, 'Content-Length': Math.min(to + 1, long) - from, 'Content-Range': `bytes ${from}-${Math.min(to + 1, long) - 1}/${long}`});
    createReadStream(path, from === undefined ? {} : {start: from, end: to}).pipe(res);
  } catch { res.writeHead(404).end(); }
});
await new Promise(done => server.listen(0, '127.0.0.1', done));
const browser = await chromium.launch({executablePath: engines().blink.browser, headless: soft,
  args: ['--no-proxy-server', ...soft ? ['--enable-unsafe-webgpu', '--use-webgpu-adapter=swiftshader'] : ['--ignore-gpu-blocklist', '--enable-gpu', ...process.platform === 'darwin' ? ['--use-angle=metal'] : []], `--window-size=${width + 60},${height + 140}`]});
try {
  const page = await (await browser.newContext(soft ? {viewport: {width, height}} : {viewport: null})).newPage();
  page.on('pageerror', error => console.log('page error', String(error).slice(0, 300)));
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.waitForFunction(() => window.setup);
  console.log('all there after', Math.round(await page.evaluate(asked => window.setup(asked), {width, height, soft})), 'ms');
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Profiler.enable');
  await cdp.send('Profiler.setSamplingInterval', {interval: 100});
  await cdp.send('Profiler.start');
  const {times, waits, parts, told} = await page.evaluate(asked => window.walk(asked), {frames});
  const {profile} = await cdp.send('Profiler.stop');
  const sorted = [...times].sort((a, b) => a - b), at = p => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
  console.log(`thread, ms a frame: middle ${at(0.5).toFixed(2)}, 95 % ${at(0.95).toFixed(2)}, most ${at(1).toFixed(2)}; frames ${times.length}; pictures ${JSON.stringify(told)}`);
  console.log('the frame waits, ms, middle', [...waits].sort((a, b) => a - b)[waits.length >> 1].toFixed(0));
  // The slowest twentieth of the frames beside those in the middle: what is more in them.
  const heavy = [...parts].sort((a, b) => b.all - a.all).slice(0, Math.max(1, Math.round(parts.length / 20))), usual = [...parts].sort((a, b) => a.all - b.all).slice(Math.floor(parts.length * 0.4), Math.ceil(parts.length * 0.6));
  const keys = [...new Set(parts.flatMap(Object.keys))].sort(), mean = (list, key) => list.reduce((sum, p) => sum + (p[key] ?? 0), 0) / list.length;
  console.log('\n| a frame, ms or calls | a middle one | one of the slowest twentieth |\n| --- | --- | --- |');
  for (const key of keys) console.log(`| ${key} | ${mean(usual, key).toFixed(3)} | ${mean(heavy, key).toFixed(3)} |`);
  // The frames' own work, by function: what runs under the walk or under what comes back from the graphics processor.
  const byId = new Map(profile.nodes.map(node => [node.id, node])), parent = new Map();
  for (const node of profile.nodes) for (const child of node.children ?? []) parent.set(child, node.id);
  const named = node => `${node.callFrame.functionName || '(anonymous)'} ${node.callFrame.url ? node.callFrame.url.split('/').pop() + ':' + (node.callFrame.lineNumber + 1) : ''}`;
  const self = new Map(), incl = new Map();
  profile.samples.forEach((id, k) => {
    const stack = [];
    for (let i = id; i; i = parent.get(i)) stack.push(byId.get(i));
    if (!stack.some(node => node.callFrame.functionName === 'window.walk' || node.callFrame.functionName === 'hear')) return;
    const d = profile.timeDeltas[k] ?? 0;
    self.set(named(stack[0]), (self.get(named(stack[0])) ?? 0) + d);
    for (const key of new Set(stack.map(named))) incl.set(key, (incl.get(key) ?? 0) + d);
  });
  for (const [title, map] of [['its own time', self], ['with what it calls', incl]]) {
    console.log(`\nthe frames' own work by function, ${title}, ms a frame:`);
    for (const [key, us] of [...map].sort((a, b) => b[1] - a[1]).slice(0, 22)) console.log(`  ${(us / 1000 / frames).toFixed(3)}  ${key}`);
  }
  writeFileSync(resolve(root, 'build/thread.cpuprofile'), JSON.stringify(profile));
} finally { await browser.close(); server.close(); }
