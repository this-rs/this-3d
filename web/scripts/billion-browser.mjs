// A billion triangles in place (examples/billion) in the real browsers of this machine: what a walk through them costs, on the
// screen and without one, and what each pass of a frame takes.
//
//   cargo run --release -p this-3d-clusters --example field -- web/examples/billion/field
//   node scripts/billion-browser.mjs [blink] [gecko] [webkit] [--gpu] [--field=folder] [--study] [--ways=words]
//
// `--gpu` refuses a software rasteriser. `--study` tries every way of doing without a part of it, or, with `--ways=a|b`, those whose
// name has one of these words.
import {createReadStream, statSync} from 'node:fs';
import {createServer} from 'node:http';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {machine} from '../support/machine.mjs';
import {openDisplay, openEngine} from './support/engines.mjs';
import {homemade} from './support/homemade.mjs';

const root = fileURLToPath(new URL('..', import.meta.url)), argv = process.argv.slice(2);
const names = argv.filter(name => !name.startsWith('--')), gpu = argv.includes('--gpu'), study = argv.includes('--study'), words = argv.find(arg => arg.startsWith('--ways='))?.slice(7).split('|');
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
const secure = homemade(serve);
console.log(JSON.stringify({machine: machine()}));
let failed = 0;
for (const engine of names.length ? names : ['blink']) {
  const display = engine !== 'blink' && process.platform === 'linux' ? await openDisplay() : null;
  let browser;
  try {
    browser = await openEngine(engine, {env: display?.env, headless: engine === 'blink' && !gpu, gpu, width: 1340, height: 860,
      args: gpu ? [] : ['--enable-unsafe-webgpu', '--use-webgpu-adapter=swiftshader'], prefs: {'dom.webgpu.enabled': true}, homemade: engine === 'webkit'});
    await browser.goto(engine === 'webkit' ? (await secure.address()).slice(0, -1) + address : `http://127.0.0.1:${server.address().port}${address}`);
    console.log(`${browser.version}: ${JSON.stringify(await browser.evaluate(async () => ({origin: location.origin, secure: isSecureContext, webgpu: !!navigator.gpu, adapter: !!await navigator.gpu?.requestAdapter()})))}`);
    const opened = await browser.evaluate(async () => {
      while (!window.billion) await new Promise(done => setTimeout(done, 50));
      const own = window.own = await window.billion.start();
      return {name: own.name, limits: own.limits, features: own.features, took: own.took, bytes: own.bytes, errors: own.errors,
        unique: own.field.unique, inPlace: own.field.inPlace};
    });
    console.log(JSON.stringify({browser: browser.version, ...opened}));
    if (gpu && /swiftshader|llvmpipe|software|basic render/i.test(opened.name)) throw new Error('a graphics processor was asked for: ' + opened.name);
    // A canvas of WebGPU does not come on a screen that is drawn in software.
    const quick = gpu ? {} : {shown: false, steps: 5};
    // Everything in six seconds is ten times as fast as one walks: what comes into sight is ten times as much.
    const walked = {from: 0.3, to: 0.4}, large = {width: 1920, height: 1080}, vast = {width: 3840, height: 2160};
    const asked = Object.entries(!study ? {'720': {}} : {
      '720': {}, '720, as one walks': walked, '720, no shadow': {...walked, more: {shadow: false}}, '720, from many frames': {...walked, more: {steady: true}},
      '720, light goes on': {...walked, more: {bounced: true}}, '720, light goes on, from many frames': {...walked, more: {bounced: true, steady: true}},
      '1080, light goes on, from many frames': {...walked, ...large, more: {bounced: true, steady: true}},
      '1080, light goes on, 8 things move': {...walked, ...large, heave: 8, more: {bounced: true, steady: true}}, '1080, 8 things move': {...walked, ...large, heave: 8, more: {steady: true}},
      '720, by 256 lamps': {...walked, lamps: 256, more: {night: true}}, '720, by 256 lamps, from many frames': {...walked, lamps: 256, more: {night: true, steady: true}},
      '720, by 256 lamps, from many frames, 32 of them move': {...walked, lamps: 256, swing: 32, more: {night: true, steady: true}},
      '1080, by 256 lamps, from many frames': {...walked, ...large, lamps: 256, more: {night: true, steady: true}},
      '1080, by 256 lamps, a quarter drawn': {...walked, ...large, lamps: 256, share: 0.5, more: {night: true, steady: true}},
      '1080': large, '1080, as one walks': {...walked, ...large}, '1080, from many frames': {...walked, ...large, more: {steady: true}},
      '1080, a quarter drawn': {...walked, ...large, share: 0.5, more: {steady: true}}, '2160': vast, '2160, as one walks': {...walked, ...vast},
      '2160, a quarter drawn': {...walked, ...vast, share: 0.5, more: {steady: true}}, '720, nothing hidden': {more: {fast: false}},
      '720, triangles not sifted': {more: {fine: false}}, '720, half a pixel': {more: {error: 0.5}}, '720, a quarter of a pixel': {more: {error: 0.25}}}).filter(([label]) => !words || words.some(word => label.includes(word)));
    // All of them again and again: what else the machine does falls on each alike, and the quickest was the least disturbed. On the
    // screen, which takes its time, once. Firefox tells ten times a second what is done: there, what is on the screen has to do.
    const told = new Map(asked.map(([label]) => [label, []])), rounds = study && engine === 'blink' ? 3 : 1;
    for (let round = 0; round < rounds; round++) for (const [label, options] of asked) {
      const own = await browser.evaluate(async options => ({...await window.billion.measure(window.own, options), errors: window.own.errors.splice(0)}), {...options, ...quick, ...round && {shown: false}});
      told.get(label).push(own);
      console.log(`${browser.version}, ${label}: ${JSON.stringify(own)}`);
    }
    if (study) {
      console.log('\n| | pictures a second | ms a frame, two on the way | ms, one at a time | triangles |\n| --- | --- | --- | --- | --- |');
      for (const [label, list] of told) {
        const least = pick => Math.min(...list.map(pick)).toFixed(1), most = pick => Math.max(...list.map(pick)).toFixed(1);
        console.log(`| ${label} | ${list[0].perSecond ?? ''} | ${least(own => own.through)} to ${most(own => own.through)} | ${least(own => own.alone.middle)} to ${most(own => own.alone.middle)} | ${list[0].counts.triangles.toLocaleString('en-US')} |`);
      }
      // What each pass takes, where the graphics processor does not tell: how much longer a frame is with it than without it and all
      // that come after.
      const names = engine === 'blink' ? await browser.evaluate(() => window.own.drawing.passes) : [];
      if (names.length) console.log(`\n| | ${names.join(' | ')} |\n| --- |${' --- |'.repeat(names.length)}`);
      if (names.length) for (const [label, options] of asked.filter(([label]) => ['720, as one walks', '720, by 256 lamps, from many frames', '720, light goes on', '1080, from many frames', '1080, light goes on, from many frames', '2160, a quarter drawn'].includes(label))) {
        const took = Array(names.length + 1).fill(Infinity);
        for (let round = 0; round < 3; round++) for (let until = 0; until <= names.length; until++) {
          const {through} = await browser.evaluate(options => window.billion.measure(window.own, options), {...options, shown: false, until});
          took[until] = Math.min(took[until], through);
        }
        console.log(`| ${label} | ${took.slice(1).map((all, k) => (all - took[k]).toFixed(2)).join(' | ')} |`);
      }
      console.log('');
    }
  } catch (error) { failed++; console.log(`${engine}: ${error.message}`); } finally { await browser?.close(); display?.close(); }
}
server.close();
secure.close();
process.exit(failed ? 1 : 0);
