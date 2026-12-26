// A hundred figures of 50,000 triangles that hang on bones, each of them walking at a moment of its own, in this engine, in Three, in Babylon and
// in PlayCanvas, on this machine and by one clock: how many pictures a second there are, how long the thread that draws has to do for each, and
// how much longer a frame takes with them than without.
//
//   cargo run --release -p this-3d-clusters --example figure -- experiments/engines/crowd
//   cargo run --release -p this-3d-clusters --example levels -- experiments/engines/crowd figure
//   cd experiments/engines && npm install && node crowd.mjs [--gpu] [--crowd=folder] [--only=this-3d,three,babylon,playcanvas] [--api=webgl|webgpu]
//     [--many=100] [--size=1920x1080] [--rounds=3] [--picture=folder] [--tune={"steady":false}] [--parts]
//
// With `--parts` it is told of this engine what each pass of a frame takes, with the figures and without.
import {build} from 'esbuild';
import {createReadStream, mkdirSync, statSync, writeFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {machine} from '../../web/support/machine.mjs';
import {openEngine} from '../../web/scripts/support/engines.mjs';

const root = fileURLToPath(new URL('.', import.meta.url)), told = name => process.argv.find(arg => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
const gpu = process.argv.includes('--gpu'), folder = resolve(told('crowd') ?? resolve(root, 'crowd')), pictures = told('picture'), rounds = Number(told('rounds') ?? 2), many = Number(told('many') ?? 100);
const [width, height] = (told('size') ?? (gpu ? '1920x1080' : '640x360')).split('x').map(Number), only = told('only')?.split(',') ?? ['this-3d', 'three', 'babylon', 'playcanvas'];
const apis = [true, false].filter(webgpu => (told('api') ?? (webgpu ? 'webgpu' : 'webgl')) === (webgpu ? 'webgpu' : 'webgl'));
await build({entryPoints: [resolve(root, 'page.js')], bundle: true, format: 'esm', splitting: true, outdir: resolve(root, 'build'), minify: true, logLevel: 'error'});
const types = {html: 'text/html', js: 'text/javascript', json: 'application/json'}, looks = new Map();
const server = createServer((req, res) => {
  const {pathname} = new URL(req.url, 'http://127.0.0.1');
  if (req.method === 'POST' && pathname.startsWith('/look/')) {
    const parts = [];
    req.on('data', part => parts.push(part)).on('end', () => { looks.set(pathname.slice(6), Buffer.concat(parts)); res.writeHead(204).end(); });
    return;
  }
  if (pathname === '/') { res.writeHead(200, {'Content-Type': 'text/html'}).end('<!doctype html><meta charset="utf-8"><title>Engines</title><body style="margin:0"><script type="module" src="/build/page.js"></script>'); return; }
  const path = /^\/crowd\/[\w.-]+$/.test(pathname) ? resolve(folder, pathname.slice(7)) : /^\/build\/[\w.-]+$/.test(pathname) ? resolve(root, '.' + pathname) : null;
  try {
    res.writeHead(200, {'Content-Type': types[path.split('.').pop()] ?? 'application/octet-stream', 'Content-Length': statSync(path).size});
    createReadStream(path).pipe(res);
  } catch { res.writeHead(404).end(); }
});
await new Promise(done => server.listen(0, '127.0.0.1', done));
console.log(JSON.stringify({machine: machine(), size: [width, height], many}));

/** One engine in a browser of its own: none has to live with what another left. */
async function ask(what) {
  const browser = await openEngine('blink', {headless: !gpu, gpu, width: width + 60, height: height + 140, args: gpu ? [] : ['--enable-unsafe-webgpu', '--use-webgpu-adapter=swiftshader']});
  const called = `${what.engine}-${what.webgpu ? 'webgpu' : 'webgl'}`;
  try {
    await browser.goto(`http://127.0.0.1:${server.address().port}/`);
    const report = await browser.evaluate(async asked => { while (!window.engines) await new Promise(done => setTimeout(done, 50)); return window.engines.measureCrowd(asked); },
      {folder: '/crowd/', width, height, many, shown: gpu, tune: JSON.parse(told('tune') ?? '{}'), ...gpu ? {} : {seconds: 1, through: 2, rounds: 1}, ...what});
    if (pictures && what.look !== undefined) {
      mkdirSync(pictures, {recursive: true});
      if (looks.has(called)) writeFileSync(resolve(pictures, called + '.rgba'), looks.get(called));
      else writeFileSync(resolve(pictures, called + '.png'), await browser.screenshot());
    }
    return report;
  } catch (error) { console.log(`${JSON.stringify(what)}: ${String(error.message).slice(0, 400)}`); return null; } finally { await browser.close(); }
}
let failed = 0;
const reports = [];
/**
 * The same, as long as the machine goes as fast as it was ever seen to: one that is shared with others may be half as fast for minutes. What was measured then is
 * measured again, up to four times; and what is told says how fast it was.
 */
let quickest = Infinity;
async function fair(what) {
  for (let turn = 0; ; turn++) {
    const report = await ask(what);
    if (!report?.pace) return report;
    quickest = Math.min(quickest, report.pace);
    if (report.pace <= 1.12 * quickest || turn === 3) return report;
    console.log(`${report.name}: ${report.all} ms while the machine took ${report.pace} ms for what it does in ${quickest}: once more`);
    if (gpu) await new Promise(done => setTimeout(done, 20_000));
  }
}
if (process.argv.includes('--parts')) {
  // As it is; without a shadow; and, for the floor alone, by programs that know nothing of what bends.
  for (const [name, more] of [['as it is', {}], ['no shadow', {shadow: false}], ['a floor alone', {many: 0, tune: {bends: false}}]]) {
    const report = await ask({engine: 'this-3d', webgpu: true, parts: true, ...more});
    if (!report) { failed++; continue; }
    console.log(`\n${name}: ${report.triangles.toLocaleString('en-US')} triangles\n| | all | ${report.passes.join(' | ')} |\n| --- |${' --- |'.repeat(report.passes.length + 1)}`);
    for (const [label, key] of [['with them', 'all'], ['with none of them', 'none']]) console.log(`| ${label} | ${report[key + 'All']} | ${report[key].join(' | ')} |`);
  }
  server.close();
  process.exit(failed ? 1 : 0);
}
for (let round = 0; round < rounds; round++) for (const engine of only) for (const webgpu of apis) {
  if (engine === 'this-3d' && !webgpu) continue;
  const report = await fair({engine, webgpu});
  if (!report) { failed++; continue; }
  reports.push({...report, what: {engine, webgpu}});
  console.log(JSON.stringify({round, ...report}));
}
// And what was measured before anybody knew that the machine can go faster.
for (const [k, {pace, what}] of reports.entries()) if (pace > 1.12 * quickest) {
  const report = await fair(what);
  if (report) reports[k] = {...report, what};
  console.log(JSON.stringify({again: true, ...report}));
}
if (pictures) for (const engine of only) for (const webgpu of apis) if (engine !== 'this-3d' || webgpu) {
  const report = await ask({engine, webgpu, look: 0.35});
  if (report) console.log(JSON.stringify(report));
  else failed++;
}
const line = name => {
  const own = reports.filter(report => report.name === name), spread = key => { const all = own.map(report => report[key]).sort((a, b) => a - b); return all.length > 1 ? `${all[0]} to ${all.at(-1)}` : `${all[0]}`; };
  return `| ${name} | ${spread('perSecond')} | ${spread('main')} | ${spread('main95')} | ${spread('all')} | ${spread('none')} | ${spread('more')} | ${spread('pace')} |`;
};
console.log(`\n| | pictures a second | ms of the thread that draws | in 95 % of the frames | ms a frame, two on the way | with none of them | what they cost | ms that the machine took for what is always the same |\n| --- | --- | --- | --- | --- | --- | --- | --- |\n${[...new Set(reports.map(({name}) => name))].map(line).join('\n')}`);
server.close();
process.exit(failed ? 1 : 0);
