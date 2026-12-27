// Probe only: where the long stops of a 4K walk come from. In one page, walks of six seconds on the screen that differ in one
// thing only: whether the canvas is given its size again before them, as every measure did so far, and whether the eye jumps.
import {createReadStream, statSync} from 'node:fs';
import {createServer} from 'node:http';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {openEngine} from './support/engines.mjs';

const root = fileURLToPath(new URL('..', import.meta.url)), field = process.env.FIELD ?? resolve(root, 'examples/billion/field');
const types = {html: 'text/html', js: 'text/javascript', json: 'application/json'};
const server = createServer((req, res) => {
  const {pathname} = new URL(req.url, 'http://127.0.0.1');
  const path = /^\/field\/[\w.-]+$/.test(pathname) ? resolve(field, pathname.slice(7)) : /^\/(examples\/billion|src)\/[\w.-]+$/.test(pathname) ? resolve(root, '.' + pathname) : null;
  try {
    res.writeHead(200, {'Content-Type': types[path.split('.').pop()] ?? 'application/octet-stream', 'Content-Length': statSync(path).size});
    createReadStream(path).pipe(res);
  } catch { res.writeHead(404).end(); }
});
await new Promise(done => server.listen(0, '127.0.0.1', done));
const soft = process.env.SOFT === '1';
const browser = await openEngine('blink', {headless: soft, gpu: !soft, width: 1340, height: 860, args: soft ? ['--enable-unsafe-webgpu', '--use-webgpu-adapter=swiftshader'] : []});
const ways = {'canvas set again, eye jumps': {reset: true, jump: true}, 'canvas set again, eye goes on': {reset: true, jump: false},
  'canvas kept, eye jumps': {reset: false, jump: true}, 'canvas kept, eye goes on': {reset: false, jump: false}};
try {
  await browser.goto(`http://127.0.0.1:${server.address().port}/examples/billion/index.html?bench&field=/field/`);
  await browser.evaluate(async () => { while (!window.billion) await new Promise(done => setTimeout(done, 50)); window.own = await window.billion.start(); });
  const told = await browser.evaluate(async ({ways, width, height, turns, seconds, offscreen}) => {
    const own = window.own, {device, drawing, context, format} = own;
    const canvas = document.querySelector('canvas');
    const next = () => new Promise(requestAnimationFrame);
    const target = offscreen ? device.createTexture({size: [width, height], format, usage: GPUTextureUsage.RENDER_ATTACHMENT}) : null;
    own.size(width, height, 0.5);
    drawing.stand(own.field.things);
    let at = 0.3, way = 1;
    const results = [];
    const names = Object.keys(ways);
    for (let turn = 0; turn < turns; turn++) {
      for (let k = 0; k < names.length; k++) {
        const name = names[(turn % 2 ? names.length - 1 - k + turn : k + turn) % names.length], {reset, jump} = ways[name];
        if (reset) { canvas.width = width; canvas.height = height; }
        // A jump goes a tenth of the walk back or on; going on, the eye walks back and forth over the same ground.
        if (jump) at = at > 0.35 ? 0.3 : 0.4;
        way = at > 0.39 ? -1 : at < 0.31 ? 1 : way;
        const gaps = [], from = await next();
        let last = from;
        const began = at;
        for (let share = 0; share < 1;) {
          at = Math.min(0.4, Math.max(0.3, began + way * 0.1 * Math.min(1, (last - from) / 1000 / seconds)));
          device.queue.submit([own.frame(own.walk(at), target ?? context.getCurrentTexture(), {steady: true}).finish()]);
          const now = await next();
          gaps.push(now - last);
          last = now;
          share = (now - from) / 1000 / seconds;
        }
        results.push({turn, name, gaps});
        await device.queue.onSubmittedWorkDone();
      }
    }
    return {results, errors: own.errors.splice(0).slice(0, 3)};
  }, {ways, width: Number(process.env.WIDE ?? 3840), height: Number(process.env.HIGH ?? 2160), turns: Number(process.env.TURNS ?? 8), seconds: Number(process.env.SECONDS ?? 5), offscreen: soft});
  console.log('errors', JSON.stringify(told.errors));
  const summary = gaps => ({fps: +(gaps.length * 1000 / gaps.reduce((a, b) => a + b, 0)).toFixed(1), firstTen: Math.round(Math.max(...gaps.slice(0, 10))),
    after: Math.round(Math.max(...gaps.slice(10))), late: gaps.slice(10).filter(g => g > 25).length, frames: gaps.length});
  for (const r of told.results) console.log(`turn ${r.turn + 1} | ${r.name} | ${JSON.stringify(summary(r.gaps))}`);
  const middle = list => [...list].sort((a, b) => a - b)[list.length >> 1];
  console.log('\n| way | a second, middle | worst of the first ten frames, middle | worst after, middle | late after the first ten, middle |\n| --- | --- | --- | --- | --- |');
  for (const name of Object.keys(ways)) {
    const own = told.results.filter(r => r.name === name).map(r => summary(r.gaps));
    console.log(`| ${name} | ${middle(own.map(x => x.fps))} | ${middle(own.map(x => x.firstTen))} | ${middle(own.map(x => x.after))} | ${middle(own.map(x => x.late))} |`);
  }
} finally { await browser.close(); server.close(); }
