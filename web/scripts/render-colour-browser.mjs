// The render contract (examples/render-contract/witness.mjs) in the real
// browsers of this machine, each at the end of its own driver, over what the
// engine mounts in a page (test/fixtures/render-contract.html).
//
//   node scripts/render-colour-browser.mjs [blink] [gecko] [webkit] [--gpu] [--only=matter:spot,glass]
import {readFileSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {renderWitness} from '../examples/render-contract/witness.mjs';
import {openDisplay, openEngine} from './support/engines.mjs';

const root = fileURLToPath(new URL('..', import.meta.url)), fixture = '/test/fixtures/render-contract.html';
const allowed = path => path === fixture || path === '/examples/render-contract/stage.mjs' ||
  /^\/(?:src\/[\w.-]+\.js|node_modules\/three\/(?:build|examples\/jsm)\/[\w./-]+\.js)$/.test(path) && !path.includes('..');
const read = name => JSON.parse(readFileSync(new URL('../../crates/optics/tests/fixtures/' + name, import.meta.url), 'utf8'));
const references = {scenes: read('lit-reference-scenes.json'), tracer: read('lit-reference-tracer.json'), matters: read('matter-reference.json'), motion: read('perspective-motion.json')};
const only = process.argv.find(name => name.startsWith('--only='))?.slice(7).split(',');

async function witness(engine, gpu) {
  const linux = process.platform === 'linux', display = engine !== 'blink' && linux ? await openDisplay() : null;
  const server = createServer(async (req, res) => {
    const {pathname} = new URL(req.url, 'http://127.0.0.1');
    try {
      if (req.method !== 'GET' || !allowed(pathname)) throw new Error('not served');
      const body = await readFile(resolve(root, '.' + pathname));
      res.writeHead(200, {'Content-Type': pathname === fixture ? 'text/html' : 'text/javascript',
        'Content-Security-Policy': "default-src 'none'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; img-src blob: data:; base-uri 'none'"}).end(body);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok));
  let browser;
  try {
    browser = await openEngine(engine, {env: display?.env, headless: engine === 'blink' && !gpu, gpu});
    await browser.goto(`http://127.0.0.1:${server.address().port}${fixture}`);
    const text = () => browser.evaluate(() => document.getElementById('result').textContent);
    for (let k = 0; await text() !== 'ready'; k++) { if (k > 150) throw new Error('The fixture did not start: ' + await text()); await new Promise(done => setTimeout(done, 100)); }
    const call = (method, ...args) => { if (process.env.TRACE) console.error('call', method); return browser.evaluate((name, list) => window.renderContract[name](...list), method, args); };
    console.log(JSON.stringify({browser: browser.version, platform: `${process.platform} ${process.arch}`, ...await renderWitness(call, references, {only, gpu})}));
    console.log(`Render colour browser check: OK (${browser.version})`);
  } finally {
    await browser?.close(); display?.close();
    await new Promise(done => server.close(done));
  }
}
const gpu = process.argv.includes('--gpu'), wanted = process.argv.slice(2).filter(name => !name.startsWith('--'));
for (const engine of wanted.length ? wanted : ['blink']) await witness(engine, gpu);
process.exit(0);
