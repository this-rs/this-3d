// Probe only: runs `ab.js` in Chrome and tells the middle of what each variant takes, and of how much more than the first.
import {build} from 'esbuild';
import {createReadStream, statSync} from 'node:fs';
import {createServer} from 'node:http';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {openEngine} from '../../web/scripts/support/engines.mjs';

const root = fileURLToPath(new URL('.', import.meta.url)), told = name => process.argv.find(arg => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
const gpu = process.argv.includes('--gpu'), folder = resolve(told('crowd') ?? resolve(root, 'crowd'));
const [width, height] = (told('size') ?? '1920x1080').split('x').map(Number);
await build({stdin: {contents: "import {measureAB} from './ab.js'; globalThis.measureAB = measureAB;", resolveDir: root}, bundle: true, format: 'esm', outfile: resolve(root, 'build/ab-page.js'), logLevel: 'error'});
const server = createServer((req, res) => {
  const {pathname} = new URL(req.url, 'http://127.0.0.1');
  if (pathname === '/') { res.writeHead(200, {'Content-Type': 'text/html'}).end('<!doctype html><meta charset="utf-8"><title>AB</title><body style="margin:0"><script type="module" src="/build/ab-page.js"></script>'); return; }
  const path = /^\/crowd\/[\w.-]+$/.test(pathname) ? resolve(folder, pathname.slice(7)) : /^\/build\/[\w.-]+$/.test(pathname) ? resolve(root, '.' + pathname) : null;
  try {
    res.writeHead(200, {'Content-Type': pathname.endsWith('.js') ? 'text/javascript' : pathname.endsWith('.json') ? 'application/json' : 'application/octet-stream', 'Content-Length': statSync(path).size});
    createReadStream(path).pipe(res);
  } catch { res.writeHead(404).end(); }
});
await new Promise(done => server.listen(0, '127.0.0.1', done));
const browser = await openEngine('blink', {headless: !gpu, gpu, width: width + 60, height: height + 140, args: gpu ? [] : ['--enable-unsafe-webgpu', '--use-webgpu-adapter=swiftshader']});
try {
  await browser.goto(`http://127.0.0.1:${server.address().port}/`);
  const report = await browser.evaluate(async asked => { while (!window.measureAB) await new Promise(done => setTimeout(done, 50)); return window.measureAB(asked); },
    {folder: '/crowd/', turning: process.argv.includes('--turning'), shown: gpu, only: told('only')?.split(',') ?? null, width, height, reps: Number(told('reps') ?? 16), frames: Number(told('frames') ?? 90), warm: Number(told('warm') ?? 12), many: Number(told('many') ?? 100)});
  const middle = list => [...list].sort((a, b) => a - b)[list.length >> 1], short = x => x.toFixed(2), names = Object.keys(report.times), first = report.times[names[0]];
  console.log('errors', JSON.stringify(report.errors.slice(0, 5)), 'counted', JSON.stringify(report.counted));
  console.log('pixels that differ from the first variant, three places:', JSON.stringify(report.differ));
  console.log('| variant | ms a frame, middle | quickest | more than ' + names[0] + ', middle of each turn | from the quarter to three quarters |');
  for (const name of names) {
    const own = report.times[name], more = own.map((x, k) => x - first[k]).sort((a, b) => a - b);
    console.log(`| ${name} | ${short(middle(own))} | ${short(Math.min(...own))} | ${short(more[more.length >> 1])} | ${short(more[more.length >> 2])} to ${short(more[3 * more.length >> 2])} |`);
  }
  console.log('ms of each pass on the graphics processor, middle of 60 frames:');
  for (const [name, own] of Object.entries(report.passes ?? {})) console.log(name, JSON.stringify(own));
} finally { await browser.close(); server.close(); }
