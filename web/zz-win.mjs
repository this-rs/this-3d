// scratch: how long the shader compiler of this machine takes for the law of rays, by what is compiled in
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {openEngine} from './scripts/support/engines.mjs';
const root = fileURLToPath(new URL('.', import.meta.url)), server = createServer(async (req, res) => { const {pathname} = new URL(req.url, 'http://127.0.0.1'); try { const body = await readFile(resolve(root, '.' + pathname)); res.writeHead(200, {'Content-Type': pathname.endsWith('.html') ? 'text/html' : 'text/javascript'}).end(body); } catch { res.writeHead(404).end(); } });
await new Promise(ok => server.listen(0, '127.0.0.1', ok));
const limit = Number(process.env.LIMIT ?? 240) * 1000, list = [[[]], [['RA_ARROWS']], [['RA_CLEAR']], [['RA_PATTERNS']], [['RA_MESHES']], [['RA_SKY', 'RA_AROUND'], 'day'], [['RA_CLEAR', 'RA_PATTERNS']], [['RA_MESHES', 'RA_CLEAR']], [['RA_MESHES', 'RA_ARROWS', 'RA_PATTERNS', 'RA_CLEAR', 'RA_SKY', 'RA_AROUND', 'RA_FOG'], 'day'], [['OLDER']], [['PAGE', 'mirror-room-1']], [['PAGE', 'glass-row-1']], [['PAGE', 'cut-2']], [['PAGE', 'matters-0']]];
const asked = process.env.ONLY?.match(/\d+/g)?.map(Number);
for (const [k, [defines, sky]] of list.entries()) {
  if (asked && !asked.includes(k)) continue;
  const browser = await openEngine('blink', {headless: true});
  try {
    await browser.goto(`http://127.0.0.1:${server.address().port}/zz-win.html`);
    while (await browser.evaluate(() => document.getElementById('result').textContent) !== 'ready') await new Promise(done => setTimeout(done, 50));
    const t = Date.now(), out = await Promise.race([browser.evaluate((...a) => window.win(...a), defines, sky ?? null, limit), new Promise(done => setTimeout(() => done('no answer'), limit + 20000))]);
    console.log((defines.join(' ') || 'nothing').padEnd(40), JSON.stringify(out), Date.now() - t);
  } catch (e) { console.log(defines.join(' '), String(e).slice(0, 300)); }
  try { await Promise.race([browser.close(), new Promise(done => setTimeout(done, 5000))]); } catch {}
}
server.close(); process.exit(0);
