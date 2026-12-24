// A billion triangles in place (examples/billion) in the real browsers of this machine: what a walk through them costs, on the
// screen and without one, and what each pass of a frame takes.
//
//   cargo run --release -p this-3d-clusters --example field -- web/examples/billion/field
//   node scripts/billion-browser.mjs [blink] [gecko] [webkit] [--gpu] [--field=folder] [--study]
//
// `--gpu` refuses a software rasteriser. `--study` tries every way of doing without a part of it.
import {execFileSync} from 'node:child_process';
import {createReadStream, mkdtempSync, readFileSync, statSync} from 'node:fs';
import {createServer} from 'node:http';
import {createServer as createSecureServer} from 'node:https';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {machine} from '../support/machine.mjs';
import {openDisplay, openEngine} from './support/engines.mjs';

const root = fileURLToPath(new URL('..', import.meta.url)), argv = process.argv.slice(2);
const names = argv.filter(name => !name.startsWith('--')), gpu = argv.includes('--gpu'), study = argv.includes('--study');
const field = resolve(argv.find(name => name.startsWith('--field='))?.slice(8) ?? resolve(root, 'examples/billion/field'));
const types = {html: 'text/html', js: 'text/javascript', json: 'application/json'};
const serve = (req, res) => {
  const {pathname} = new URL(req.url, 'http://127.0.0.1');
  const path = pathname.startsWith('/field/') && /^\/field\/[\w.-]+$/.test(pathname) ? resolve(field, pathname.slice(7))
    : /^\/(examples\/billion|src)\/[\w.-]+$/.test(pathname) ? resolve(root, '.' + pathname) : null;
  try {
    res.writeHead(200, {'Content-Type': types[path.split('.').pop()] ?? 'application/octet-stream', 'Content-Length': statSync(path).size});
    createReadStream(path).pipe(res);
  } catch { res.writeHead(404).end(); }
};
const server = createServer(serve), address = '/examples/billion/index.html?bench&field=/field/';
await new Promise(done => server.listen(0, '127.0.0.1', done));
// A browser may keep WebGPU from a page that others could listen to, and count this machine's own among them: Safari does. The
// same page is served to it with a certificate that this machine makes for itself.
let secure = null;
async function served() {
  if (!secure) {
    const folder = mkdtempSync(join(tmpdir(), 'this-3d-')), [key, cert] = ['key.pem', 'cert.pem'].map(name => join(folder, name));
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '2', '-subj', '/CN=localhost',
      '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1'], {stdio: 'ignore'});
    secure = createSecureServer({key: readFileSync(key), cert: readFileSync(cert)}, serve);
    await new Promise(done => secure.listen(0, '127.0.0.1', done));
  }
  return `https://localhost:${secure.address().port}${address}`;
}
console.log(JSON.stringify({machine: machine()}));
let failed = 0;
for (const engine of names.length ? names : ['blink']) {
  const display = engine !== 'blink' && process.platform === 'linux' ? await openDisplay() : null;
  let browser;
  try {
    browser = await openEngine(engine, {env: display?.env, headless: engine === 'blink' && !gpu, gpu, width: 1340, height: 860,
      args: gpu ? [] : ['--enable-unsafe-webgpu', '--use-webgpu-adapter=swiftshader'], prefs: {'dom.webgpu.enabled': true}, homemade: engine === 'webkit'});
    await browser.goto(engine === 'webkit' ? await served() : `http://127.0.0.1:${server.address().port}${address}`);
    console.log(`${browser.version}: ${JSON.stringify(await browser.evaluate(async () => ({origin: location.origin, secure: isSecureContext, webgpu: !!navigator.gpu, adapter: !!await navigator.gpu?.requestAdapter()})))}`);
    const opened = await browser.evaluate(async () => {
      while (!window.billion) await new Promise(done => setTimeout(done, 50));
      const own = window.own = await window.billion.start();
      return {name: own.name, limits: own.limits, features: own.features, took: own.took, bytes: own.bytes, errors: own.errors,
        unique: own.field.unique, inPlace: own.field.inPlace};
    });
    console.log(JSON.stringify({browser: browser.version, ...opened}));
    if (gpu && /swiftshader|llvmpipe|software|basic render/i.test(opened.name)) throw new Error('a graphics processor was asked for: ' + opened.name);
    const ask = async (label, options) => {
      const told = await browser.evaluate(async options => ({...await window.billion.measure(window.own, options), errors: window.own.errors.splice(0)}), options);
      console.log(`${browser.version}, ${label}: ${JSON.stringify(told)}`);
    };
    // A canvas of WebGPU does not come on a screen that is drawn in software.
    const quick = gpu ? {} : {shown: false, steps: 3};
    await ask('720', {...quick});
    if (study) {
      await ask('720 again', {...quick});
      await ask('720, nothing hidden', {...quick, more: {fast: false}});
      await ask('720, triangles not sifted', {...quick, more: {fine: false}});
      await ask('720, half a pixel', {...quick, more: {error: 0.5}});
      await ask('720, a quarter of a pixel', {...quick, more: {error: 0.25}});
      await ask('1080', {...quick, width: 1920, height: 1080});
      await ask('2160', {...quick, width: 3840, height: 2160});
    }
  } catch (error) { failed++; console.log(`${engine}: ${error.message}`); } finally { await browser?.close(); display?.close(); }
}
server.close();
secure?.close();
process.exit(failed ? 1 : 0);
