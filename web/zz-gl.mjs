// scratch : node zz-gl.mjs SCÈNE voie [moteur] : ce que le compilateur d'ombreurs dit d'une scène de la comparaison
import {readFile} from 'node:fs/promises'; import {createServer} from 'node:http'; import {resolve} from 'node:path'; import {fileURLToPath} from 'node:url';
import {openEngine} from './scripts/support/engines.mjs'; import {frames} from './examples/same-picture/scenes.mjs';
const [name, light = 'traced', engine = 'blink'] = process.argv.slice(2), {scene, time = 0} = frames().find(f => f.name === name);
const root = fileURLToPath(new URL('.', import.meta.url)), server = createServer(async (req, res) => { const {pathname} = new URL(req.url, 'http://127.0.0.1'); try { const body = await readFile(resolve(root, '.' + pathname)); res.writeHead(200, {'Content-Type': pathname.endsWith('.html') ? 'text/html' : 'text/javascript'}).end(body); } catch { res.writeHead(404).end(); } });
await new Promise(ok => server.listen(0, '127.0.0.1', ok));
const browser = await openEngine(engine, {headless: true});
await browser.goto(`http://127.0.0.1:${server.address().port}/test/fixtures/render-contract.html`);
while (await browser.evaluate(() => document.getElementById('result').textContent) !== 'ready') await new Promise(done => setTimeout(done, 50));
console.log(await browser.evaluate(async ([doc, light, time]) => {
  const said = []; console.error = (...a) => said.push(a.join(' ').slice(0, 3000)); console.warn = console.error;
  try { await window.renderContract.mount(doc, 48, 36, {light}, time); } catch (e) { said.push(String(e)); }
  return said.join('\n') || 'rien à redire';
}, [scene, light, time]));
process.exit(0);
