// scratch: the liquid and glass frames by the GLSL tracer against the Rust one
import {readFileSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {whole} from './examples/liquid-light/scenes.mjs';
import {openDisplay, openEngine} from './scripts/support/engines.mjs';
const root = fileURLToPath(new URL('.', import.meta.url)), read = n => JSON.parse(readFileSync('../crates/optics/tests/fixtures/' + n, 'utf8'));
const server = createServer(async (req, res) => { const {pathname} = new URL(req.url, 'http://127.0.0.1'); try { const body = await readFile(resolve(root, '.' + pathname)); res.writeHead(200, {'Content-Type': pathname.endsWith('.html') ? 'text/html' : 'text/javascript'}).end(body); } catch { res.writeHead(404).end(); } });
await new Promise(ok => server.listen(0, '127.0.0.1', ok));
const engine = process.argv[2] ?? 'blink', wanted = process.argv[3]?.split(',');
const display = engine !== 'blink' ? await openDisplay() : null, browser = await openEngine(engine, {env: display?.env, headless: engine === 'blink'});
await browser.goto(`http://127.0.0.1:${server.address().port}/zz-rays.html`);
while (await browser.evaluate(() => document.getElementById('result').textContent) !== 'ready') await new Promise(done => setTimeout(done, 50));
const bytes = v => { v = Math.min(Math.max(v, 0), 1); return 255 * (v <= .0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - .055); };
const jobs = [];
const doc = read('liquid-light-scenes.json'), tracer = read('liquid-light-tracer.json');
whole(doc).forEach((f, k) => { const t = tracer.frames[k], n = f.width * f.height; jobs.push({name: f.name, scene: f.scene, width: f.width, height: f.height, ids: Array.from({length: n}, (_, i) => parseInt(t.ids.slice(2 * i, 2 * i + 2), 16)), colour: Array.from({length: 3 * n}, (_, i) => bytes(parseInt(t.colour.slice(4 * i, 4 * i + 4), 16) * tracer.colourUnit))}); });
for (const base of ['lit-reference', 'film-reference']) { const d = read(base + '-scenes.json'), t = read(base + '-tracer.json'); [...d.frames, ...(d.kinds ? [d.kinds, d.glass] : [])].forEach((f, k) => { const s = t.frames[k]; jobs.push({name: base + ' ' + (f.name ?? k), scene: f.scene, width: d.width, height: d.height, ids: s.ids, colour: s.colour.map(v => bytes(v * t.colourUnit))}); }); }
for (const j of jobs) {
  if (wanted && !wanted.some(n => j.name.startsWith(n))) continue;
  const {pixels, fault, ms} = await browser.evaluate((s, w, h) => window.rays.draw(s, w, h), j.scene, j.width, j.height);
  if (fault) { console.log(fault.slice(0, 2000)); break; }
  const by = new Map();
  for (let i = 0; i < j.width * j.height; i++) { const far = Math.max(...[0, 1, 2].map(c => Math.abs(pixels[3 * i + c] - j.colour[3 * i + c]))), row = by.get(j.ids[i]) ?? {n: 0, beyond: 0, worst: 0, all: []}; row.n++; row.all.push(far); if (far > 1.05) row.beyond++; row.worst = Math.max(row.worst, far); by.set(j.ids[i], row); }
  console.log(j.name.padEnd(28), ms.toFixed(0) + ' ms', [...by].sort((a, b) => a[0] - b[0]).map(([id, r]) => `${id}: ${r.beyond}/${r.n} worst ${r.worst.toFixed(1)} mid ${r.all.sort((a, b) => a - b)[r.n >> 1].toFixed(2)}`).join(' | '));
}
await browser.close(); display?.close(); server.close(); process.exit(0);
