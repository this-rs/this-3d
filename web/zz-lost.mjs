// scratch: which call goes wrong once a context was lost and given back: node zz-lost.mjs scene
import {openStage, reference} from './scripts/support/stage.mjs';
import {readFileSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {openEngine} from './scripts/support/engines.mjs';
const root = fileURLToPath(new URL('.', import.meta.url)), server = createServer(async (req, res) => { const {pathname} = new URL(req.url, 'http://127.0.0.1'); try { const body = await readFile(resolve(root, '.' + pathname)); res.writeHead(200, {'Content-Type': pathname.endsWith('.html') ? 'text/html' : 'text/javascript'}).end(body); } catch { res.writeHead(404).end(); } });
await new Promise(ok => server.listen(0, '127.0.0.1', ok));
const browser = await openEngine('blink', {headless: true});
await browser.goto(`http://127.0.0.1:${server.address().port}/test/fixtures/render-contract.html`);
while (await browser.evaluate(() => document.getElementById('result').textContent) !== 'ready') await new Promise(done => setTimeout(done, 50));
const {frames} = reference('same-picture-scenes.json'), {scene, light} = frames.find(f => f.name === process.argv[2]);
console.log(await browser.evaluate(async (doc, light) => {
  const said = [], P = WebGL2RenderingContext.prototype;
  await window.renderContract.mount(doc, 48, 36, {light}, 0);
  await window.renderContract.loseAndRestore();
  for (const name of Object.getOwnPropertyNames(P)) {
    const d = Object.getOwnPropertyDescriptor(P, name);
    if (typeof d.value !== 'function' || name === 'getError') continue;
    const f = d.value;
    P[name] = function (...a) { const b = this.getError(), r = f.apply(this, a), e = this.getError(); if (b || e) said.push(`${name}(${a.map(x => typeof x === 'object' ? x?.constructor?.name : x).join()}) avant ${b} après ${e} ${new Error().stack.split('\n').slice(2, 9).map(s => s.trim().replace(/http:\/\/127.0.0.1:\d+/, '')).join(' < ')}`); return r; };
  }
  try { await window.renderContract.capture(0); } catch (error) { said.push(error.message); }
  return said.slice(0, 6).join('\n');
}, scene, light));
await browser.close(); server.close(); process.exit(0);
