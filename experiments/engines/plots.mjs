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
    createReadStream(path, from === undefined ? {} : {start: from, end: to}).pipe(res);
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
    const answer = browser.evaluate(async asked => { while (!window.engines) await new Promise(done => setTimeout(done, 50)); return window.engines.measurePlots(asked); }, asked);
    // One that has no more room may say nothing at all.
    const report = await Promise.race([answer, new Promise((_, no) => { late = setTimeout(() => no(new Error('it said nothing for five minutes')), 300_000); })]);
    if (pictures) { mkdirSync(pictures, {recursive: true}); writeFileSync(resolve(pictures, `${what.engine}-${what.webgpu ? 'webgpu' : 'webgl'}-${what.side ?? 0}.png`), await browser.screenshot()); }
    return report;
  } catch (error) { return {failed: String(error.message).split('\n')[0].slice(0, 200)}; } finally { clearTimeout(late); await browser.close().catch(() => {}); }
}
if (process.argv.includes('--probe')) {
  const biggest = Math.max(...sizes);
  for (const side of [0, biggest]) { const told = await ask({engine: 'this-3d', webgpu: true, side, parts: true, tune: {steps: true}}); console.log(`PAS ${side ? 'avec' : 'sans'} ${told.all ?? told.failed} : ${(told.passes ?? []).map((name, k) => name + ' ' + told.ms[k]).join(' ; ')}`); }
  for (const patched of [[], ['looks'], ['hollow'], ['looks', 'hollow'], ['held'], ['level'], ['lean'], ['corner'], ['sun'], ['corner', 'sun'], ['early'], ['corner', 'early'], ['first'], []]) {
    const told = await ask({engine: 'this-3d', webgpu: true, side: biggest, seconds: 0.5, rounds: 3, tune: {patched}});
    console.log(`ESSAI images ${patched.join('+') || 'tel quel'} : ${told.ms ?? told.failed}`);
  }
  for (const room of [980, 1470, 4900, 6223]) { const told = await ask({engine: 'this-3d', webgpu: true, side: biggest, seconds: 0.5, rounds: 3, tune: {room}}); console.log(`ESSAI place ${room} : ${told.ms ?? told.failed} ${JSON.stringify(told.told)}`); }
  for (const patched of [[], ['sun'], ['early'], ['first']]) { const told = await ask({engine: 'this-3d', webgpu: true, side: 0, seconds: 0.5, rounds: 3, tune: {patched}}); console.log(`ESSAI nu ${patched.join('+') || 'tel quel'} : ${told.ms ?? told.failed}`); }
  server.close();
  process.exit(0);
}
let failed = 0;
const lines = [], line = (name, side, {bytes, whole, ms, without, main, jump, perSecond, failed: why}) => lines.push(why ? `| ${name} | ${side} | ${why} | | | | | |`
  : `| ${name} | ${side} | ${Math.round(bytes / 1e6).toLocaleString('en')} | ${(whole / 1000).toFixed(1)} | ${jump === undefined ? '' : `${Math.round(jump)}`} | ${main === undefined ? '' : main.toFixed(2)} | ${perSecond ?? ''} | ${ms} (${without}) |`);
for (let round = 0; round < Number(told('rounds') ?? 1); round++) for (const engine of only) for (const webgpu of engine === 'this-3d' ? [true] : apis) {
  const bare = await ask({engine, webgpu, side: 0});
  if (bare.failed) { failed++; console.log(`${engine}: ${bare.failed}`); continue; }
  for (const side of engine === 'this-3d' ? [Math.max(...sizes)] : sizes) {
    // Four bytes for each texel of three maps, with a third more for their levels. What does not even go into the memory of the whole
    // machine is not tried: a browser that ran out of it leaves the next one little.
    const all = many * 3 * 4 * side * side * 4 / 3, room = machine().memoryGB * 2 ** 30;
    const own = engine !== 'this-3d' && all > 0.8 * room ? {failed: `${Math.round(all / 1e9)} GB, and the machine has ${Math.round(room / 1e9)}`} : await ask({engine, webgpu, side});
    console.log(JSON.stringify({engine, webgpu, side, round, without: bare.ms, ...own}));
    line(bare.name, side, {...own, bytes: own.bytes - bare.bytes, without: bare.ms});
    // What it has no room for it will have no more room for when it is larger.
    if (own.failed) { if (engine === 'this-3d') failed++; break; }
  }
}
console.log(`\n| | pictures of so many texels a side | MB of the graphics processor for them | s until all is there | ms after a leap, at the most | ms of the page's own thread, in 95 % of the frames | pictures a second | ms a frame (without them) |\n| --- | --- | --- | --- | --- | --- | --- | --- |\n${lines.join('\n')}`);
server.close();
process.exit(failed ? 1 : 0);
