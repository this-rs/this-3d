// The field of a billion triangles in Three, Babylon and PlayCanvas, and in this engine, on this machine and by one clock: what each
// holds of it when it is given every triangle, and when it is given the level of each thing that is no more than a pixel off; the
// same with the shadow of the sun, by the cascades that each has; and at how many pixels that shadow is not where it should be.
//
//   cargo run --release -p this-3d-clusters --example field -- web/examples/billion/field
//   cargo run --release -p this-3d-clusters --example levels -- web/examples/billion/field
//   cd experiments/engines && npm install && node run.mjs [--gpu] [--rounds=3] [--field=folder] [--only=this-3d,three,babylon,playcanvas] [--picture=folder] [--size=1280x720]
//     [--api=webgl|webgpu] [--skip=time,whole,shadow,looks,truth] [--tune={"bias":0.1,"slope":0.01}]
import {build} from 'esbuild';
import {createReadStream, mkdirSync, statSync, writeFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {machine} from '../../web/support/machine.mjs';
import {openEngine} from '../../web/scripts/support/engines.mjs';

const root = fileURLToPath(new URL('.', import.meta.url)), told = name => process.argv.find(arg => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
const gpu = process.argv.includes('--gpu'), field = resolve(told('field') ?? resolve(root, '../../web/examples/billion/field')), pictures = told('picture');
const only = told('only')?.split(',') ?? ['nothing', 'this-3d', 'three', 'babylon', 'playcanvas'], [width, height] = (told('size') ?? (gpu ? '1280x720' : '640x360')).split('x').map(Number);
const skip = new Set(told('skip')?.split(',')), apis = [false, true].filter(webgpu => (told('api') ?? (webgpu ? 'webgpu' : 'webgl')) === (webgpu ? 'webgpu' : 'webgl'));
await build({entryPoints: [resolve(root, 'page.js')], bundle: true, format: 'esm', splitting: true, outdir: resolve(root, 'build'), minify: true, logLevel: 'error'});
const types = {html: 'text/html', js: 'text/javascript', json: 'application/json'};
const looks = new Map();
const server = createServer((req, res) => {
  const {pathname} = new URL(req.url, 'http://127.0.0.1');
  if (req.method === 'POST' && pathname.startsWith('/look/')) {
    const parts = [];
    req.on('data', part => parts.push(part)).on('end', () => { looks.set(pathname.slice(6), Buffer.concat(parts)); res.writeHead(204).end(); });
    return;
  }
  if (pathname === '/') { res.writeHead(200, {'Content-Type': 'text/html'}).end('<!doctype html><meta charset="utf-8"><title>Engines</title><body style="margin:0"><script type="module" src="/build/page.js"></script>'); return; }
  const path = /^\/field\/[\w.-]+$/.test(pathname) ? resolve(field, pathname.slice(7)) : /^\/build\/[\w.-]+$/.test(pathname) ? resolve(root, '.' + pathname) : null;
  try {
    res.writeHead(200, {'Content-Type': types[path.split('.').pop()] ?? 'application/octet-stream', 'Content-Length': statSync(path).size});
    createReadStream(path).pipe(res);
  } catch { res.writeHead(404).end(); }
});
await new Promise(done => server.listen(0, '127.0.0.1', done));
console.log(JSON.stringify({machine: machine()}));
let failed = 0;
const rounds = Number(told('rounds') ?? 1), reports = [];
/** Asks a page of an engine for something, in a browser of its own: none has to live with what another left. */
async function ask(what, then = () => {}) {
  const browser = await openEngine('blink', {headless: !gpu, gpu, width: width + 60, height: height + 140, args: gpu ? [] : ['--enable-unsafe-webgpu', '--use-webgpu-adapter=swiftshader']});
  try {
    await browser.goto(`http://127.0.0.1:${server.address().port}/`);
    const asked = {folder: '/field/', width, height, ...what.engine !== 'this-3d' && JSON.parse(told('tune') ?? '{}'), ...gpu ? {} : {shown: !what.webgpu, steps: 2, tries: 1, seconds: 1}, ...what};
    const report = await browser.evaluate(async asked => { while (!window.engines) await new Promise(done => setTimeout(done, 50)); return window.engines.measure(asked); }, asked);
    await then(browser, report);
    return report;
  } catch (error) {
    failed++;
    console.log(`${JSON.stringify(what)}: ${String(error.message).slice(0, 400)}`);
    return null;
  } finally { await browser.close(); }
}
// One after the other and all of them again: what else the machine does falls on each alike.
for (let round = 0; round < (skip.has('time') ? 0 : rounds); round++) for (const engine of only) for (const webgpu of apis) for (const [whole, shadow] of [[false, false], [false, true], [true, false], [true, true]]) {
  // What takes a surface as it is given has nothing to be told twice, and what takes a sixth of a second is known after one round.
  if (engine === 'nothing' ? whole || shadow : engine === 'this-3d' ? !(webgpu && whole) : whole && (shadow || round > 0)) continue;
  if (shadow && skip.has('shadow') || whole && engine !== 'this-3d' && skip.has('whole')) continue;
  await ask({engine, webgpu, whole, shadow, ...whole && engine !== 'this-3d' && {tries: 1}}, async (browser, report) => {
    reports.push(report);
    console.log(JSON.stringify({browser: browser.version, round, ...report}));
    if (pictures) { mkdirSync(pictures, {recursive: true}); writeFileSync(resolve(pictures, `${engine}-${webgpu ? 'webgpu' : 'webgl'}${shadow ? '-shadow' : ''}.png`), await browser.screenshot()); }
  });
}
const middle = list => list.slice().sort((a, b) => a - b)[list.length >> 1];
console.log('\n| | ms a frame, two on the way | ms, one at a time | ms at the worst twentieth | pictures a second | triangles |\n| --- | --- | --- | --- | --- | --- |');
const called = ({name, whole, shadow}) => `${name}, ${whole ? 'every triangle given' : 'levels given'}${shadow ? ', the shadow of the sun' : ''}`;
for (const key of new Set(reports.map(called))) {
  const own = reports.filter(report => called(report) === key), spread = list => `${middle(list)} (${Math.min(...list)} to ${Math.max(...list)})`;
  console.log(`| ${key} | ${spread(own.map(report => report.through))} | ${spread(own.map(report => report.alone.middle))} | ${spread(own.map(report => report.alone.p95))} | ${middle(own.map(report => report.perSecond ?? 0))} | ${own[0].triangles.toLocaleString('en')} |`);
}
/**
 * How much of the sun gets to each pixel, in an engine: what the shadow leaves of what the sun adds. That of this engine, drawn four
 * times as fine, is what each is held to: `crates/clusters-gpu/tests/frames.rs` holds it to the tracer.
 */
if (!skip.has('looks')) {
  const shares = [0.05, 0.2, 0.35, 0.5, 0.65, 0.8], names = new Map(), linear = Float32Array.from({length: 256}, (_, k) => k / 255 <= 0.04045 ? k / 255 / 12.92 : ((k / 255 + 0.055) / 1.055) ** 2.4);
  const all = only.filter(name => name !== 'nothing').flatMap(engine => engine === 'this-3d' ? [{engine, webgpu: true, whole: true}] : apis.map(webgpu => ({engine, webgpu})));
  for (const one of [...skip.has('truth') ? [] : [{engine: 'this-3d', webgpu: true, whole: true, error: 0.25}], ...all]) for (const more of [{dark: true}, {}, {shadow: true}]) {
    const report = await ask({...one, ...more, looks: shares});
    if (report) names.set(`${one.engine}-${one.webgpu ? 'webgpu' : 'webgl'}-${one.error ?? 1}`, report.name);
  }
  const part = (name, k) => {
    const [dark, open, shadow] = ['dark', 'open', 'shadow'].map(kind => looks.get(`${name}-${kind}-${k}`)), light = (from, i) => linear[from[4 * i]] + linear[from[4 * i + 1]] + linear[from[4 * i + 2]];
    if (!dark || !open || !shadow) return null;
    // Where the sun adds next to nothing nobody can say.
    return Float32Array.from({length: width * height}, (_, i) => { const sun = light(open, i) - light(dark, i); return sun < 0.12 ? NaN : (light(shadow, i) - light(dark, i)) / sun; });
  };
  console.log('\n| | pixels away from edges | in the shadow | otherwise there | the sun is off by, on the average, at an edge |\n| --- | --- | --- | --- | --- |');
  for (const [name, title] of names) {
    let inside = 0, dark = 0, wrong = 0, edge = 0, off = 0;
    for (const k of shares.keys()) {
      const truth = part('this-3d-webgpu-0.25', k), own = part(name, k);
      if (!truth || !own) continue;
      for (let y = 1; y < height - 1; y++) for (let x = 1; x < width - 1; x++) {
        const i = y * width + x;
        if (Number.isNaN(truth[i]) || Number.isNaN(own[i])) continue;
        let low = true, high = true;
        for (let j = 0; j < 9; j++) { const there = truth[i + (Math.floor(j / 3) - 1) * width + j % 3 - 1]; low &&= there < 0.1; high &&= there > 0.9; }
        const away = Math.abs(own[i] - truth[i]);
        if (low || high) { inside++; dark += low; wrong += away > 0.5; } else { edge++; off += Math.min(away, 1); }
      }
    }
    console.log(`| ${title} | ${inside.toLocaleString('en')} | ${(100 * dark / inside).toFixed(1)} % | ${(1000 * wrong / inside).toFixed(2)} of 1,000 | ${(off / edge).toFixed(3)} |`);
  }
  // What each is held to is drawn by this engine: where all the others say the same, and it does not, it is this one that is wrong.
  const others = [...names.keys()].filter(name => !name.startsWith('this-3d'));
  if (others.length > 1 && names.has('this-3d-webgpu-0.25')) {
    let asked = 0, alone = 0;
    for (const k of shares.keys()) {
      const truth = part('this-3d-webgpu-0.25', k), theirs = others.map(name => part(name, k));
      if (!truth || theirs.some(own => !own)) continue;
      for (let y = 2; y < height - 2; y++) for (let x = 2; x < width - 2; x++) {
        const i = y * width + x, lit = truth[i] > 0.5;
        if (Number.isNaN(truth[i]) || theirs.some(own => Number.isNaN(own[i]))) continue;
        asked++;
        // Nor is it beside an edge of theirs, which each has a little elsewhere.
        let all = theirs.every(own => own[i] > 0.5 !== lit);
        for (let j = 0; all && j < 25; j++) all = theirs.every(own => own[i + (Math.floor(j / 5) - 2) * width + j % 5 - 2] > 0.5 !== lit);
        alone += all;
      }
    }
    console.log(`\nWhere all others say something else than what they are held to, away from their edges: ${alone.toLocaleString('en')} of ${asked.toLocaleString('en')} pixels`);
    // All have the same maps for their shadows, and miss alike what is smaller than a texel of these: one of 1,000 is more than that.
    if (alone * 1000 > asked) { failed++; console.log('That is too many: what they are held to is not true.'); }
  }
  if (pictures) for (const [name, data] of looks) writeFileSync(resolve(pictures, name + '.rgba'), data);
}
server.close();
process.exit(failed ? 1 : 0);
