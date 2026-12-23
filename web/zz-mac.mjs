// scratch: what the maps of a sky hold on this machine, and a few pixels of a scene that it lights
import {readFileSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {judge, unpack} from './examples/same-picture/witness.mjs';
import {openStage} from './scripts/support/stage.mjs';
import {openDisplay, openEngine} from './scripts/support/engines.mjs';
const root = fileURLToPath(new URL('.', import.meta.url)), read = n => JSON.parse(readFileSync(new URL('../crates/optics/tests/fixtures/' + n, import.meta.url), 'utf8'));
const scenes = read('same-picture-scenes.json'), tracer = read('same-picture-tracer.json'), {width, height, unit} = scenes, gpu = process.argv.includes('--gpu');
const server = createServer(async (req, res) => { const {pathname} = new URL(req.url, 'http://127.0.0.1'); try { const body = await readFile(resolve(root, '.' + pathname)); res.writeHead(200, {'Content-Type': pathname.endsWith('.html') ? 'text/html' : 'text/javascript'}).end(body); } catch { res.writeHead(404).end(); } });
await new Promise(ok => server.listen(0, '127.0.0.1', ok));
for (const engine of process.argv.slice(2).filter(a => !a.startsWith('--'))) {
  const display = engine !== 'blink' && process.platform === 'linux' ? await openDisplay() : null, browser = await openEngine(engine, {env: display?.env, headless: engine === 'blink' && !gpu, gpu});
  await browser.goto(`http://127.0.0.1:${server.address().port}/zz-mac.html`);
  while (await browser.evaluate(() => document.getElementById('result').textContent) !== 'ready') await new Promise(done => setTimeout(done, 50));
  console.log(engine, browser.version);
  for (const line of await browser.evaluate(() => window.mac.maps())) console.log('  ', line);
  for (const [k, {name, scene}] of scenes.frames.entries()) {
    if (!/^(lit|mirror|glass|clear|sky)/.test(name)) continue;
    const pixels = await browser.evaluate((s, w, h) => window.mac.draw(s, w, h), scene, width, height);
    if (typeof pixels === 'string') { console.log(name, pixels.slice(0, 600)); continue; }
    const traced = unpack(tracer.frames[k], unit), told = judge(traced, pixels, {strict: 1, edge: 1}, true), bad = [...told.beyond, ...told.stray].slice(0, 3);
    console.log(name.padEnd(18), 'beyond', told.beyond.length, 'stray', told.stray.length, 'worst', told.worst.toFixed(1), told.worstEdge.toFixed(1), bad.map(i => `${i % width},${i / width | 0}: ${pixels.slice(3 * i, 3 * i + 3)} for ${traced.colour.slice(3 * i, 3 * i + 3).map(v => v.toFixed(0))}`).join(' | '));
  }
  await browser.close(); display?.close();
}
for (const engine of process.argv.slice(2).filter(a => !a.startsWith('--'))) {
  const stage = await openStage(engine, {gpu});
  for (const [k, {name, scene, light}] of scenes.frames.entries()) for (const way of light === 'traced' ? ['traced'] : [light, 'traced']) {
    if (!/^(lit|mirror|glass|clear|sky|embossed|cut|layered)/.test(name)) continue;
    const {pixels} = await stage.call('mount', scene, width, height, {light: way}), traced = unpack(tracer.frames[k], unit), told = judge(traced, pixels, {strict: 1, edge: 24}, true), bad = [...told.beyond, ...told.stray].slice(0, 3);
    console.log('page', name.padEnd(18), way ?? 'screen', 'beyond', told.beyond.length, 'stray', told.stray.length, 'worst', told.worst.toFixed(1), told.worstEdge.toFixed(1), bad.map(i => `${i % width},${i / width | 0}: ${pixels.slice(3 * i, 3 * i + 3)} for ${traced.colour.slice(3 * i, 3 * i + 3).map(v => v.toFixed(0))}`).join(' | '));
  }
  await stage.close();
}
server.close(); process.exit(0);
