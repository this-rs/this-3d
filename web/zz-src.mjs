// scratch: the shaders that a page of Three compiles for a scene, written to a folder
import {readFileSync, writeFileSync, mkdirSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {openEngine} from './scripts/support/engines.mjs';
const root = fileURLToPath(new URL('.', import.meta.url)), scenes = JSON.parse(readFileSync(new URL('../crates/optics/tests/fixtures/same-picture-scenes.json', import.meta.url), 'utf8'));
const server = createServer(async (req, res) => { const {pathname} = new URL(req.url, 'http://127.0.0.1'); try { const body = await readFile(resolve(root, '.' + pathname)); res.writeHead(200, {'Content-Type': pathname.endsWith('.html') ? 'text/html' : 'text/javascript'}).end(body); } catch { res.writeHead(404).end(); } });
await new Promise(ok => server.listen(0, '127.0.0.1', ok));
const [names, way, out] = process.argv.slice(2); mkdirSync(out, {recursive: true});
for (const name of names.split(',')) {
  const browser = await openEngine('blink', {headless: true});
  await browser.goto(`http://127.0.0.1:${server.address().port}/test/fixtures/render-contract.html`);
  while (await browser.evaluate(() => document.getElementById('result').textContent) !== 'ready') await new Promise(done => setTimeout(done, 50));
  const list = await browser.evaluate(async (scene, w, h, light) => {
    const set = new Map(), own = WebGL2RenderingContext.prototype.shaderSource, kinds = new WeakMap(), make = WebGL2RenderingContext.prototype.createShader;
    WebGL2RenderingContext.prototype.createShader = function (kind) { const s = make.call(this, kind); kinds.set(s, kind); return s; };
    WebGL2RenderingContext.prototype.shaderSource = function (s, text) { if (kinds.get(s) === this.FRAGMENT_SHADER) set.set(text, set.size); return own.call(this, s, text); };
    await window.renderContract.mount(scene, w, h, {light});
    return [...set.keys()];
  }, scenes.frames.find(f => f.name === name).scene, scenes.width, scenes.height, way);
  for (const [k, text] of list.entries()) { writeFileSync(`${out}/${name}-${k}.frag`, text); console.log(name, k, text.length, text.match(/#define SHADER_NAME .*/)?.[0] ?? '', text.includes('raSee') ? 'rays' : ''); }
  await browser.close();
}
server.close(); process.exit(0);
