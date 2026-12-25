// Sixty-four plots of ground, each with a picture of its own on it, in every engine: of what size the pictures may be, how much of the
// graphics processor they take, how long it takes until all is there that one sees, and how long a frame takes with them and without.
//
//   (cd crates/clusters && cargo run --release --example plots -- ../../experiments/engines/plots)
//   cd experiments/engines && npm install && node plots.mjs [--gpu] [--plots=folder] [--only=this-3d,three,babylon,playcanvas] [--sizes=1024,8192]
//     [--api=webgl|webgpu] [--picture=folder] [--size=1920x1080] [--many=64] [--rounds=1]
//
// Others hold a picture whole, with all its levels, as they are given it: a JPEG for each of its three maps. Each plot is given its own, as
// if no two were alike. The first size that one of them cannot hold is told, and larger ones are not tried.
import {build} from 'esbuild';
import {createReadStream, mkdirSync, readFileSync, statSync, writeFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {machine} from '../../web/support/machine.mjs';
import {openEngine} from '../../web/scripts/support/engines.mjs';

const root = fileURLToPath(new URL('.', import.meta.url)), told = name => process.argv.find(arg => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
const gpu = process.argv.includes('--gpu'), folder = resolve(told('plots') ?? resolve(root, 'plots')), pictures = told('picture'), plot = JSON.parse(readFileSync(resolve(folder, 'plot.json'), 'utf8'));
const [width, height] = (told('size') ?? (gpu ? '1920x1080' : '480x270')).split('x').map(Number), only = told('only')?.split(',') ?? ['this-3d', 'three', 'babylon', 'playcanvas'];
const sizes = (told('sizes')?.split(',').map(Number) ?? plot.sizes).slice().sort((a, b) => a - b), many = Number(told('many') ?? 64), apis = [true, false].filter(webgpu => (told('api') ?? (webgpu ? 'webgpu' : 'webgl')) === (webgpu ? 'webgpu' : 'webgl'));
await build({entryPoints: [resolve(root, 'page.js')], bundle: true, format: 'esm', splitting: true, outdir: resolve(root, 'build'), minify: true, logLevel: 'error'});
const types = {html: 'text/html', js: 'text/javascript', json: 'application/json', jpg: 'image/jpeg'};
// What is asked for is in memory: how fast a disk is does not count, for any of them.
const held = new Map(), whole = path => held.get(path) ?? (held.set(path, readFileSync(path)), held.get(path));
const server = createServer((req, res) => {
  const {pathname} = new URL(req.url, 'http://127.0.0.1');
  if (req.method === 'POST' && pathname.startsWith('/look/')) {
    const parts = [];
    req.on('data', part => parts.push(part)).on('end', () => { if (pictures) { mkdirSync(pictures, {recursive: true}); writeFileSync(resolve(pictures, pathname.slice(6) + '.rgba'), Buffer.concat(parts)); } res.writeHead(204).end(); });
    return;
  }
  if (pathname === '/') { res.writeHead(200, {'Content-Type': 'text/html'}).end('<!doctype html><meta charset="utf-8"><title>Engines</title><body style="margin:0"><script type="module" src="/build/page.js"></script>'); return; }
  const path = /^\/plots\/[\w.-]+$/.test(pathname) ? resolve(folder, pathname.slice(7)) : /^\/build\/[\w.-]+$/.test(pathname) ? resolve(root, '.' + pathname) : null;
  try {
    const long = statSync(path).size, head = {'Content-Type': types[path.split('.').pop()] ?? 'application/octet-stream', 'Cache-Control': 'no-store'};
    const [, from, to] = /^bytes=(\d+)-(\d+)$/.exec(req.headers.range ?? '')?.map(Number) ?? [];
    if (from === undefined) res.writeHead(200, {...head, 'Content-Length': long});
    else res.writeHead(206, {...head, 'Content-Length': Math.min(to + 1, long) - from, 'Content-Range': `bytes ${from}-${Math.min(to + 1, long) - 1}/${long}`});
    if (path.startsWith(folder)) res.end(from === undefined ? whole(path) : whole(path).subarray(from, to + 1));
    else createReadStream(path).pipe(res);
  } catch { res.writeHead(404).end(); }
});
await new Promise(done => server.listen(0, '127.0.0.1', done));
console.log(JSON.stringify({machine: machine(), size: [width, height], many, sizes}));

/** One engine, with pictures of this size or none, in a browser of its own: none has to live with what another left. */
async function ask(what) {
  const browser = await openEngine('blink', {headless: !gpu, gpu, width: width + 60, height: height + 140, args: gpu ? [] : ['--enable-unsafe-webgpu', '--use-webgpu-adapter=swiftshader']});
  let late;
  try {
    await browser.goto(`http://127.0.0.1:${server.address().port}/`);
    const asked = {folder: '/plots/', width, height, many, shown: gpu, ...gpu ? {} : {seconds: 0, through: 2}, ...what};
    const answer = browser.evaluate(async asked => { while (!window.engines) await new Promise(done => setTimeout(done, 50)); globalThis.TUNE = asked.tune; return window.engines[asked.stream ? 'measureStream' : 'measurePlots'](asked); }, asked);
    // One that has no more room may say nothing at all.
    const report = await Promise.race([answer, new Promise((_, no) => { late = setTimeout(() => no(new Error('it said nothing for five minutes')), 300_000); })]);
    if (pictures) { mkdirSync(pictures, {recursive: true}); writeFileSync(resolve(pictures, `${what.engine}-${what.webgpu ? 'webgpu' : 'webgl'}-${what.side ?? 0}.png`), await browser.screenshot()); }
    return report;
  } catch (error) { return {failed: String(error.message).split('\n')[0].slice(0, 200)}; } finally { clearTimeout(late); await browser.close().catch(() => {}); }
}
let failed = 0;
const lines = [], line = (name, side, {bytes, whole, ms, without, main, jump, perSecond, failed: why}) => lines.push(why ? `| ${name} | ${side} | ${why} | | | | | |`
  : `| ${name} | ${side} | ${Math.round(bytes / 1e6).toLocaleString('en')} | ${(whole / 1000).toFixed(1)} | ${jump === undefined ? '' : `${Math.round(jump)}`} | ${main === undefined ? '' : main.toFixed(2)} | ${perSecond ?? ''} | ${ms} (${without}) |`);
const tunes = {kept: {room: 1470}, own: {room: 1470, cache: 'no-store'}, more: {room: 1470, cache: 'no-store', reads: 16}, large: {cache: 'no-store'}};
for (let round = 0; round < Number(told('rounds') ?? 2); round++) for (const [name, tune] of Object.entries(tunes)) {
  const report = await ask({stream: true, side: Math.max(...sizes), tune: {...tune, timed: gpu, wait: !gpu}, ...gpu ? {} : {seconds: 3, leaps: 3}});
  console.log(JSON.stringify({tune: name, round, ...report, lines: undefined}));
  for (const [k, line] of (report.lines ?? []).entries()) console.log(JSON.stringify({tune: name, leap: k, line}));
}
server.close();
process.exit(failed ? 1 : 0);
