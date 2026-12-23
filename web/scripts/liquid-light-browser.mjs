// The light of a liquid (examples/liquid-light/witness.mjs) in the real browsers of this machine, each at the end of its own
// driver, over what the engine mounts in a page (test/fixtures/render-contract.html).
//
//   node scripts/liquid-light-browser.mjs [blink] [gecko] [webkit] [--gpu] [--only=film,rough] [--cost]
//
// `--gpu` refuses a software rasteriser. `--cost` adds what a frame costs, on the machine that it names.
import {readFileSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {liquidLightCost, liquidLightWitness} from '../examples/liquid-light/witness.mjs';
import {machine} from '../support/machine.mjs';
import {openDisplay, openEngine} from './support/engines.mjs';

const root = fileURLToPath(new URL('..', import.meta.url)), fixture = '/test/fixtures/render-contract.html';
const allowed = path => [fixture, '/examples/render-contract/stage.mjs', '/authoring/world-profile.js'].includes(path) ||
  /^\/(?:src\/[\w.-]+\.js|node_modules\/three\/(?:build|examples\/jsm)\/[\w./-]+\.js)$/.test(path) && !path.includes('..');
const read = name => JSON.parse(readFileSync(new URL('../../crates/optics/tests/fixtures/' + name, import.meta.url), 'utf8'));
const references = {films: read('film-reference-scenes.json'), filmTracer: read('film-reference-tracer.json'), scenes: read('liquid-light-scenes.json'), tracer: read('liquid-light-tracer.json')};
const only = process.argv.find(name => name.startsWith('--only='))?.slice(7).split(','), gpu = process.argv.includes('--gpu');

async function witness(engine) {
  const display = engine !== 'blink' && process.platform === 'linux' ? await openDisplay() : null;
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
    const call = (method, ...args) => browser.evaluate((name, list) => window.renderContract[name](...list), method, args);
    const report = await liquidLightWitness(call, references, {only});
    if (gpu && /swiftshader|llvmpipe|software|basic render/i.test(report.renderer)) throw new Error('a graphics processor was asked for: ' + report.renderer);
    console.log(JSON.stringify({browser: browser.version, platform: `${process.platform} ${process.arch}`, ...report}));
    if (process.argv.includes('--cost')) console.log(JSON.stringify({browser: browser.version, machine: machine(), ...await liquidLightCost(call, references.scenes, {frames: gpu ? 60 : 6})}));
    console.log(`Liquid light browser check: OK (${browser.version})`);
  } finally {
    await browser?.close(); display?.close();
    await new Promise(done => server.close(done));
  }
}
const wanted = process.argv.slice(2).filter(name => !name.startsWith('--'));
for (const engine of wanted.length ? wanted : ['blink']) await witness(engine);
process.exit(0);
