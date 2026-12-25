// The page of the render contract (test/fixtures/render-contract.html) in a real browser at the end of its own driver:
// `call(method, ...args)` asks its stage. What it may read is said here, and nothing else is served.
import {readFileSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {openDisplay, openEngine} from './engines.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url)), fixture = '/test/fixtures/render-contract.html';
const allowed = path => [fixture, '/examples/render-contract/stage.mjs', '/authoring/world-profile.js'].includes(path) ||
  /^\/(?:src\/[\w.-]+\.js|node_modules\/three\/(?:build|examples\/jsm)\/[\w./-]+\.js)$/.test(path) && !path.includes('..');
/** A stored reference of the Rust tracer. */
export const reference = name => JSON.parse(readFileSync(new URL('../../../crates/optics/tests/fixtures/' + name, import.meta.url), 'utf8'));
/** The command line of a witness: the engines asked for, `--only=a,b` and `--gpu`. */
export function asked(argv = process.argv.slice(2)) {
  const engines = argv.filter(name => !name.startsWith('--'));
  return {engines: engines.length ? engines : ['blink'], only: argv.find(name => name.startsWith('--only='))?.slice(7).split(','), gpu: argv.includes('--gpu')};
}

export async function openStage(engine, {gpu = false, embeddedPictures = false} = {}) {
  // The bitmap diagnostic uses Three's ImageBitmapLoader, which fetches the local
  // object URL of an embedded image. Keep the existing default policy for other
  // witnesses, and never permit HTTP connections for this diagnostic.
  const connect = embeddedPictures ? ' connect-src blob:;' : '';
  const display = engine !== 'blink' && process.platform === 'linux' ? await openDisplay() : null;
  const server = createServer(async (req, res) => {
    const {pathname} = new URL(req.url, 'http://127.0.0.1');
    try {
      if (req.method !== 'GET' || !allowed(pathname)) throw new Error('not served');
      const body = await readFile(resolve(root, '.' + pathname));
      res.writeHead(200, {'Content-Type': pathname === fixture ? 'text/html' : 'text/javascript',
        'Content-Security-Policy': "default-src 'none'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; img-src blob: data:;" + connect + " base-uri 'none'"}).end(body);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok));
  let browser;
  const close = async () => {
    await browser?.close(); display?.close();
    await new Promise(done => server.close(done));
  };
  try {
    browser = await openEngine(engine, {env: display?.env, headless: engine === 'blink' && !gpu, gpu});
    await browser.goto(`http://127.0.0.1:${server.address().port}${fixture}`);
    const text = () => browser.evaluate(() => document.getElementById('result').textContent);
    for (let k = 0; await text() !== 'ready'; k++) { if (k > 150) throw new Error('The fixture did not start: ' + await text()); await new Promise(done => setTimeout(done, 100)); }
  } catch (error) { await close(); throw error; }
  const call = async (method, ...args) => {
    if (process.env.TRACE) console.error('call', method);
    try { return await browser.evaluate((name, list) => window.renderContract[name](...list), method, args); }
    catch (error) { throw new Error(`${engine}, asked to ${method}: ${error.message}`, {cause: error}); }
  };
  return {call, evaluate: browser.evaluate, version: browser.version, close};
}
