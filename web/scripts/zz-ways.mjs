// A figure of 2,006 triangles made into another one of 200,832 in a browser, in a Worker, while the world where it stands goes
// on (`web/examples/detailed-figure`): what is seen changes and nothing else does, a stroke is taken back and made again to the
// byte, and what it all takes is told, with the name of the machine.
//
//   node scripts/detailed-figure-browser.mjs [blink] [gecko] [webkit] [--gpu] [--native=PATH] [--out=DIR]
//
// `--gpu` refuses a software rasteriser. `--native` has the edits done by the `mesh-edit` binary at PATH, through a local
// server, where its WebAssembly was not built. `--out` keeps the pictures.
import assert from 'node:assert/strict';
import {spawn, spawnSync} from 'node:child_process';
import {existsSync, mkdirSync, writeFileSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {STROKES} from '../examples/detailed-figure/figure.mjs';
import {machine, rounded} from '../support/machine.mjs';
import {openDisplay, openEngine} from './support/engines.mjs';

const root = fileURLToPath(new URL('..', import.meta.url)), options = process.argv.slice(2), told = name => options.find(option => option.startsWith(`--${name}=`))?.slice(name.length + 3);
const tracer = existsSync(resolve(root, 'build/optics.wasm')), hardware = options.includes('--gpu'), native = told('native'), out = told('out'), page = '/examples/detailed-figure/zz-ways.html';
const allowed = path => !path.includes('..') && /^\/(?:examples\/(?:detailed-figure\/[\w-]+\.(?:mjs|html)|mesh-authoring\/wasm\/mesh_edit(?:_bg)?\.(?:js|wasm))|test\/fixtures\/webgl-ledger\.mjs|build\/optics\.wasm|(?:src|authoring|support|presentation)\/[\w.-]+\.js|node_modules\/(?:three\/build|three\/examples\/jsm|@dimforge\/rapier3d-compat\/dist)\/[\w./-]+\.m?js)$/.test(path);
const TYPES = {html: 'text/html', js: 'text/javascript', mjs: 'text/javascript', wasm: 'application/wasm'};

/** One request to the native editor, as the page would ask its WebAssembly. */
const nativeEdit = request => new Promise((done, fail) => {
  const child = spawn(native, [], {stdio: ['pipe', 'pipe', 'pipe']}), answer = [], wrong = [];
  child.stdout.on('data', chunk => answer.push(chunk)); child.stderr.on('data', chunk => wrong.push(chunk));
  child.once('error', fail).once('close', code => code === 0 ? done(Buffer.concat(answer)) : fail(new Error(String(Buffer.concat(wrong)).trim())));
  child.stdin.on('error', () => {}).end(request);
});
/** The memory of the processes that this one started, as the system counts it; null where it cannot be known. */
function resident() {
  const {status, stdout} = spawnSync('ps', ['-axo', 'pid=,ppid=,rss=,comm='], {encoding: 'utf8'});
  if (status !== 0) return null;
  const rows = stdout.trim().split('\n').map(line => /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/.exec(line)).filter(Boolean).map(([, pid, parent, kilobytes, name]) => ({pid: +pid, parent: +parent, bytes: 1024 * kilobytes, name})), ours = new Set([process.pid]);
  for (let grew = true; grew;) { grew = false; for (const {pid, parent} of rows) if (ours.has(parent) && !ours.has(pid)) { ours.add(pid); grew = true; } }
  return rows.filter(({pid, name}) => ours.has(pid) && pid !== process.pid && !/\bps$|Xvfb|driver|mesh-edit/i.test(name)).reduce((sum, {bytes}) => sum + bytes, 0) || null;
}

async function witness(engine) {
  const display = engine !== 'blink' && process.platform === 'linux' ? await openDisplay() : null, refused = [];
  const server = createServer(async (req, res) => {
    const {pathname} = new URL(req.url, 'http://127.0.0.1');
    try {
      if (native && req.method === 'POST' && pathname === '/edit') {
        const chunks = []; for await (const chunk of req) chunks.push(chunk);
        try { res.writeHead(200, {'Content-Type': 'application/json'}).end(await (await import('../support/mesh-editor.mjs')).nativeEditor(native)(Buffer.concat(chunks))); } catch (error) { res.writeHead(422).end(String(error.message)); }
        return;
      }
      if (req.method !== 'GET' || !allowed(pathname)) throw new Error('not served');
      const body = await readFile(resolve(root, '.' + pathname));
      res.writeHead(200, {'Content-Type': TYPES[pathname.split('.').at(-1)], 'Cache-Control': 'no-store'}).end(body);
    } catch { refused.push(pathname); res.writeHead(404).end(); }
  });
  await new Promise((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok));
  let browser;
  try {
    browser = await openEngine(engine, {env: display?.env, headless: engine === 'blink' && !hardware, gpu: hardware});
    await browser.goto(`http://127.0.0.1:${server.address().port}${page}?samples=${process.env.SAMPLES ?? 4}&witness${native ? '&edit=/edit' : ''}${tracer ? '&tracer' : ''}`);
    for (let k = 0; !await browser.evaluate(() => window.figure?.ready ?? false); k++) { if (k > 150) throw new Error('The page did not start: refused ' + refused); await new Promise(done => setTimeout(done, 100)); }
    const got = await browser.evaluate(async () => { const {pictures, ...rest} = await window.run(); window.pictures = pictures; const [width, height] = rest.size, url = pixels => { const canvas = Object.assign(document.createElement('canvas'), {width, height}), at = canvas.getContext('2d'), image = at.createImageData(width, height); for (let k = 0; k < 4 * width * height; k++) image.data[k] = k % 4 === 3 ? 255 : pixels[k]; at.putImageData(image, 0, 0); return canvas.toDataURL('image/png'); }; return {rest, kept: Object.fromEntries(Object.entries(pictures).map(([n, p]) => [n, url(p)]))}; });
    if (out) { mkdirSync(out, {recursive: true}); for (const [name, text] of Object.entries(got.kept)) writeFileSync(resolve(out, `${engine}-${name}.png`), Buffer.from(text.split(',')[1], 'base64')); }
    return got.rest;
  } finally { await browser?.close(); server.close(); display?.close(); }
}

const engines = options.filter(name => !name.startsWith('--')), reports = [];
for (const engine of engines.length ? engines : ['blink']) {
  const report = await witness(engine);
  console.log(JSON.stringify(report, (_, value) => typeof value === 'number' && !Number.isInteger(value) ? rounded(value) : value, 1));
  reports.push(report);
}
console.log(JSON.stringify({machine: machine(), editor: native ? 'native' : 'WebAssembly', engines: reports.map(({engine}) => engine)}));
