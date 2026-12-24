// The field of a billion triangles in Three, Babylon and PlayCanvas, and in this engine, on this machine and by one clock: what each
// holds of it when it is given every triangle, and when it is given the level of each thing that is no more than a pixel off.
//
//   cargo run --release -p this-3d-clusters --example field -- web/examples/billion/field
//   cargo run --release -p this-3d-clusters --example levels -- web/examples/billion/field
//   cd experiments/engines && npm install && node run.mjs [--gpu] [--rounds=3] [--field=folder] [--only=this-3d,three,babylon,playcanvas] [--picture=folder]
import {build} from 'esbuild';
import {createReadStream, mkdirSync, statSync, writeFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {machine} from '../../web/support/machine.mjs';
import {openEngine} from '../../web/scripts/support/engines.mjs';

const root = fileURLToPath(new URL('.', import.meta.url)), told = name => process.argv.find(arg => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
const gpu = process.argv.includes('--gpu'), field = resolve(told('field') ?? resolve(root, '../../web/examples/billion/field')), pictures = told('picture');
const only = told('only')?.split(',') ?? ['nothing', 'this-3d', 'three', 'babylon', 'playcanvas'];
await build({entryPoints: [resolve(root, 'page.js')], bundle: true, format: 'esm', splitting: true, outdir: resolve(root, 'build'), minify: true, logLevel: 'error'});
const types = {html: 'text/html', js: 'text/javascript', json: 'application/json'};
const server = createServer((req, res) => {
  const {pathname} = new URL(req.url, 'http://127.0.0.1');
  if (pathname === '/') { res.writeHead(200, {'Content-Type': 'text/html'}).end('<!doctype html><meta charset="utf-8"><title>Engines</title><body style="margin:0"><script type="module" src="/build/page.js"></script>'); return; }
  const path = /^\/field\/[\w.-]+$/.test(pathname) ? resolve(field, pathname.slice(7)) : /^\/build\/[\w.-]+$/.test(pathname) ? resolve(root, '.' + pathname) : null;
  try {
    res.writeHead(200, {'Content-Type': types[path.split('.').pop()] ?? 'application/octet-stream', 'Content-Length': statSync(path).size});
    createReadStream(path).pipe(res);
  } catch { res.writeHead(404).end(); }
});
await new Promise(done => server.listen(0, '127.0.0.1', done));
console.log(JSON.stringify({machine: machine()}));
let failed = 0;
const rounds = Number(told('rounds') ?? 1), reports = [];
// One after the other and all of them again: what else the machine does falls on each alike.
for (let round = 0; round < rounds; round++) for (const engine of only) for (const webgpu of [false, true]) for (const whole of [false, true]) {
  // What takes a surface as it is given has nothing to be told twice, and what takes a sixth of a second is known after one round.
  if (engine === 'nothing' ? whole : engine === 'this-3d' ? !(webgpu && whole) : whole && round > 0) continue;
  // Each in a browser of its own: none has to live with what another left.
  const browser = await openEngine('blink', {headless: !gpu, gpu, width: 1340, height: 860, args: gpu ? [] : ['--enable-unsafe-webgpu', '--use-webgpu-adapter=swiftshader']});
  try {
    await browser.goto(`http://127.0.0.1:${server.address().port}/`);
    const asked = {engine, webgpu, whole, folder: '/field/', ...whole && engine !== 'this-3d' && {tries: 1}, ...(gpu ? {} : {shown: false, steps: 2, tries: 1, width: 640, height: 360})};
    const report = await browser.evaluate(async asked => { while (!window.engines) await new Promise(done => setTimeout(done, 50)); return window.engines.measure(asked); }, asked);
    reports.push(report);
    console.log(JSON.stringify({browser: browser.version, round, ...report}));
    if (pictures) { mkdirSync(pictures, {recursive: true}); writeFileSync(resolve(pictures, `${engine}-${webgpu ? 'webgpu' : 'webgl'}.png`), await browser.screenshot()); }
  } catch (error) { failed++; console.log(`${engine}, ${webgpu ? 'WebGPU' : 'WebGL'}, ${whole ? 'every triangle' : 'levels'}: ${String(error.message).slice(0, 400)}`); } finally { await browser.close(); }
}
const middle = list => list.slice().sort((a, b) => a - b)[list.length >> 1];
console.log('\n| | ms a frame, two on the way | ms, one at a time | ms at the worst twentieth | pictures a second | triangles |\n| --- | --- | --- | --- | --- | --- |');
for (const key of new Set(reports.map(({name, whole}) => `${name}, ${whole ? 'every triangle given' : 'levels given'}`))) {
  const own = reports.filter(({name, whole}) => key === `${name}, ${whole ? 'every triangle given' : 'levels given'}`), spread = list => `${middle(list)} (${Math.min(...list)} to ${Math.max(...list)})`;
  console.log(`| ${key} | ${spread(own.map(report => report.through))} | ${spread(own.map(report => report.alone.middle))} | ${spread(own.map(report => report.alone.p95))} | ${middle(own.map(report => report.perSecond ?? 0))} | ${own[0].triangles.toLocaleString('en-US')} |`);
}
server.close();
process.exit(failed ? 1 : 0);
