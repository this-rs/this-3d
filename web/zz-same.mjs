// scratch: mounts each frame in Chrome, dumps pictures and numbers
import {readFileSync, writeFileSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {deflateSync} from 'node:zlib';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {judge, unpack} from './examples/same-picture/witness.mjs';
import {openDisplay, openEngine} from './scripts/support/engines.mjs';
const root = fileURLToPath(new URL('.', import.meta.url)), fixture = '/test/fixtures/render-contract.html';
const read = name => JSON.parse(readFileSync(new URL('../crates/optics/tests/fixtures/' + name, import.meta.url), 'utf8'));
const scenes = read('same-picture-scenes.json'), tracer = read('same-picture-tracer.json');
const crc = (() => { const t = Array.from({length: 256}, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ c >>> 1 : c >>> 1; return c >>> 0; }); return b => { let c = 0xffffffff; for (const x of b) c = t[(c ^ x) & 255] ^ c >>> 8; return (c ^ 0xffffffff) >>> 0; }; })();
function png(w, h, rgb) {
  const raw = Buffer.alloc(h * (3 * w + 1)); for (let y = 0; y < h; y++) for (let x = 0; x < 3 * w; x++) raw[y * (3 * w + 1) + 1 + x] = Math.max(0, Math.min(255, Math.round(rgb[y * 3 * w + x])));
  const chunk = (type, data) => { const body = Buffer.concat([Buffer.from(type), data]), out = Buffer.alloc(body.length + 8); out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE(crc(body), body.length + 4); return out; };
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const server = createServer(async (req, res) => { const {pathname} = new URL(req.url, 'http://127.0.0.1'); try { const body = await readFile(resolve(root, '.' + pathname)); res.writeHead(200, {'Content-Type': pathname.endsWith('.html') ? 'text/html' : 'text/javascript'}).end(body); } catch { res.writeHead(404).end(); } });
await new Promise(ok => server.listen(0, '127.0.0.1', ok));
const engine = process.argv[2] ?? 'blink', wanted = process.argv[3]?.split(','), options = JSON.parse(process.env.MOUNT ?? '{}');
const display = engine !== 'blink' ? await openDisplay() : null, browser = await openEngine(engine, {env: display?.env, headless: engine === 'blink'});
await browser.goto(`http://127.0.0.1:${server.address().port}${fixture}`);
while (await browser.evaluate(() => document.getElementById('result').textContent) !== 'ready') await new Promise(done => setTimeout(done, 50));
const {width, height, unit} = scenes, S = 8;
for (const [k, {name, light, scene}] of scenes.frames.entries()) {
  if (wanted && !wanted.some(n => name.startsWith(n))) continue;
  const t0 = Date.now(), {pixels, ...rest} = await browser.evaluate((s, w, h, o) => window.renderContract.mount(s, w, h, o), scene, width, height, {light, ...options}), traced = unpack(tracer.frames[k], unit), told = judge(traced, pixels);
  if (process.env.TIME) console.log('  ', Date.now() - t0, 'ms'); console.log(name.padEnd(16), 'inside', told.pixels, 'exact', told.exact, 'beyond', told.beyond.length, 'worst', told.worst.toFixed(1), 'middle', told.middle.toFixed(2), 'edges', told.edges, told.stray.length, told.worstEdge.toFixed(1));
  if (process.env.CELLS && name === 'matters') { const cells = {}; told.out.forEach((v, i) => { const k = (i % width / 12 | 0) + 4 * (i / width / 12 | 0); const a = Math.max(...[0, 1, 2].map(c => Math.abs(traced.colour[3 * i + c] - pixels[3 * i + c]))); (cells[k] ??= {out: 0, apart: [], signed: 0}).out = Math.max(cells[k].out, v); cells[k].apart.push(a); cells[k].signed += [0, 1, 2].reduce((t, c) => t + pixels[3 * i + c] - traced.colour[3 * i + c], 0) / 3 / 144; }); for (const [k, v] of Object.entries(cells)) console.log('  cell', k, 'out', v.out.toFixed(2), 'median apart', v.apart.sort((a, b) => a - b)[72].toFixed(2), 'signed', v.signed.toFixed(2)); }
  if (process.env.LIST) for (const index of [...told.beyond, ...told.stray].slice(0, +process.env.LIST)) console.log('   ', index % width, index / width | 0, 'id', traced.ids[index], 'tracer', traced.colour.slice(3 * index, 3 * index + 3).map(v => v.toFixed(1)).join(' '), '[', [0, 1, 2].map(c => traced.low[3 * index + c].toFixed(0) + '..' + traced.high[3 * index + c].toFixed(0)).join(' '), '] webgl', pixels.slice(3 * index, 3 * index + 3).join(' '));
  const W = width * S * 3 + 2 * S, out = new Float64Array(W * height * S * 3).fill(128);
  for (let y = 0; y < height * S; y++) for (let x = 0; x < width * S; x++) for (let c = 0; c < 3; c++) {
    const index = 3 * ((y / S | 0) * width + (x / S | 0)) + c, put = (n, v) => { out[3 * (y * W + x + n * (width * S + S)) + c] = v; };
    put(0, traced.colour[index]); put(1, pixels[index]); put(2, Math.min(255, 8 * told.out[index / 3 | 0]));
  }
  if (process.env.AT) for (const at of process.env.AT.split(';')) { const [x, y] = at.split(',').map(Number), i = y * width + x; console.log('   at', at, 'webgl', pixels.slice(3 * i, 3 * i + 3).join(' '), 'edge', traced.edges.has(i)); }
  writeFileSync(`/tmp/t332/same-${name}.png`, png(W, height * S, out));
}
await browser.close(); display?.close(); server.close(); process.exit(0);
