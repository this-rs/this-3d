// The room of `light_goes_on_in_a_room` in every engine, with what each has for the light that goes on from what it falls on: how far that
// is from what many ways bring, where no light falls straight, and how long a frame takes with it and without.
//
//   (cd crates/clusters-gpu && cargo run --release --example room -- ../../experiments/engines/room 1280 720)
//   cd experiments/engines && npm install && node room.mjs [--gpu] [--room=folder] [--only=this-3d,three,babylon] [--frames=64]
//     [--picture=folder] [--tune={"intensity":8}] [--time]
//
// The others have settings that go by the size of a scene, and no rule for them: `TRIED` is what was tried here, and each is held to the
// truth with those that bring it the nearest.
import {build} from 'esbuild';
import {createReadStream, mkdirSync, readFileSync, statSync, writeFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {machine} from '../../web/support/machine.mjs';
import {openEngine} from '../../web/scripts/support/engines.mjs';

const root = fileURLToPath(new URL('.', import.meta.url)), told = name => process.argv.find(arg => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
const gpu = process.argv.includes('--gpu'), folder = resolve(told('room') ?? resolve(root, 'room')), pictures = told('picture'), room = JSON.parse(readFileSync(resolve(folder, 'room.json'), 'utf8'));
const [width, height] = room.size, only = told('only')?.split(',') ?? ['this-3d', 'three', 'babylon'], frames = Number(told('frames') ?? 64), timed = process.argv.includes('--time') || gpu;
const TRIED = {
  'this-3d': [{}],
  three: [[1, 8], [2, 16], [3, 16]].flatMap(([slices, steps]) => [2, 4, 8].flatMap(intensity => [2.5, 5].map(radius => ({slices, steps, intensity, radius})))),
  babylon: [0.1, 0.2, 0.4].flatMap(intensity => [0.25, 0.5, 1].map(radius => ({intensity, radius}))),
};
await build({entryPoints: [resolve(root, 'page.js')], bundle: true, format: 'esm', splitting: true, outdir: resolve(root, 'build'), minify: true, logLevel: 'error'});
const types = {html: 'text/html', js: 'text/javascript', json: 'application/json'}, looks = new Map();
const server = createServer((req, res) => {
  const {pathname} = new URL(req.url, 'http://127.0.0.1');
  if (req.method === 'POST' && pathname.startsWith('/look/')) {
    const parts = [];
    req.on('data', part => parts.push(part)).on('end', () => { looks.set(pathname.slice(6), Buffer.concat(parts)); res.writeHead(204).end(); });
    return;
  }
  if (pathname === '/') { res.writeHead(200, {'Content-Type': 'text/html'}).end('<!doctype html><meta charset="utf-8"><title>Engines</title><body style="margin:0"><script type="module" src="/build/page.js"></script>'); return; }
  const path = /^\/room\/[\w.-]+$/.test(pathname) ? resolve(folder, pathname.slice(6)) : /^\/build\/[\w.-]+$/.test(pathname) ? resolve(root, '.' + pathname) : null;
  try {
    res.writeHead(200, {'Content-Type': types[path.split('.').pop()] ?? 'application/octet-stream', 'Content-Length': statSync(path).size});
    createReadStream(path).pipe(res);
  } catch { res.writeHead(404).end(); }
});
await new Promise(done => server.listen(0, '127.0.0.1', done));
console.log(JSON.stringify({machine: machine(), size: room.size, places: room.truth.length, unsure: room.unsure}));

/** One engine, with these settings, in a browser of its own. */
async function ask(what) {
  const browser = await openEngine('blink', {headless: !gpu, gpu, width: width + 60, height: height + 140, args: gpu ? [] : ['--enable-unsafe-webgpu', '--use-webgpu-adapter=swiftshader']});
  try {
    await browser.goto(`http://127.0.0.1:${server.address().port}/`);
    return await browser.evaluate(async asked => { while (!window.engines) await new Promise(done => setTimeout(done, 50)); return window.engines.measureRoom(asked); },
      {folder: '/room/', width, height, webgpu: true, frames, shown: gpu, ...what});
  } catch (error) { console.log(`${JSON.stringify(what)}: ${String(error.message).slice(0, 400)}`); return null; } finally { await browser.close(); }
}
const linear = Float32Array.from({length: 256}, (_, k) => k / 255 <= 0.04045 ? k / 255 / 12.92 : ((k / 255 + 0.055) / 1.055) ** 2.4);
/** How far off the light is that falls from all around on what is in the shade, as a share of it; and how much more there is of it. */
function off(name) {
  const picture = looks.get(name);
  let all = 0, away = 0, more = 0;
  for (const [at, light, color] of room.truth) for (let c = 0; c < 3; c++) {
    const now = linear[picture[4 * at + c]] * Math.PI / color[c];
    all += light[c] * color[c];
    away += Math.abs(now - light[c]) * color[c];
    more += (now - light[c]) * color[c];
  }
  return {off: away / all, more: more / all};
}
const lines = [];
let failed = 0;
for (const engine of only) {
  let best = null;
  for (const tune of told('tune') ? [JSON.parse(told('tune'))] : TRIED[engine]) {
    const report = await ask({engine, tune, through: 0});
    if (!report) { failed++; continue; }
    const own = {...off(`${engine}-webgpu-bounced`), tune, name: report.name, picture: looks.get(`${engine}-webgpu-bounced`)};
    console.log(`${own.name} ${JSON.stringify(tune)}: ${(100 * own.off).toFixed(1)} % off, ${(100 * own.more).toFixed(1)} % more`);
    if (!best || own.off < best.off) best = own;
  }
  if (!best) continue;
  const bare = await ask({engine, tune: best.tune, bounced: false, through: timed ? 120 : 0}), nothing = off(`${engine}-webgpu-bare`), whole = timed ? await ask({engine, tune: best.tune}) : null;
  lines.push(`| ${best.name} | ${JSON.stringify(best.tune)} | ${(100 * best.off).toFixed(1)} % | ${(100 * best.more).toFixed(1)} % | ${(100 * nothing.off).toFixed(1)} % | ${whole?.ms ?? '–'} | ${bare?.ms ?? '–'} |`);
  if (pictures) { mkdirSync(pictures, {recursive: true}); writeFileSync(resolve(pictures, engine + '.rgba'), best.picture); writeFileSync(resolve(pictures, engine + '-bare.rgba'), looks.get(`${engine}-webgpu-bare`)); }
}
console.log(`\n| | with | off by, in the shade | more, in all | off without it | ms a frame | without it |\n| --- | --- | --- | --- | --- | --- | --- |\n${lines.join('\n')}`);
server.close();
process.exit(failed ? 1 : 0);
