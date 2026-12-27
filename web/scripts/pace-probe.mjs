// Probe only: the walk of examples/billion in 4K, a quarter drawn, in turn with a page that draws nothing but one colour in
// 4K: what the machine itself keeps of the sixty pictures a second, at the same moment.
import {createReadStream, statSync} from 'node:fs';
import {createServer} from 'node:http';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {openEngine} from './support/engines.mjs';

const root = fileURLToPath(new URL('..', import.meta.url)), field = resolve(root, 'examples/billion/field');
const types = {html: 'text/html', js: 'text/javascript', json: 'application/json'};
const server = createServer((req, res) => {
  const {pathname} = new URL(req.url, 'http://127.0.0.1');
  const path = pathname.startsWith('/field/') && /^\/field\/[\w.-]+$/.test(pathname) ? resolve(field, pathname.slice(7))
    : /^\/(examples\/billion|src)\/[\w.-]+$/.test(pathname) ? resolve(root, '.' + pathname) : null;
  try {
    res.writeHead(200, {'Content-Type': types[path.split('.').pop()] ?? 'application/octet-stream', 'Content-Length': statSync(path).size});
    createReadStream(path).pipe(res);
  } catch { res.writeHead(404).end(); }
});
await new Promise(done => server.listen(0, '127.0.0.1', done));
const browser = await openEngine('blink', {headless: false, gpu: true, width: 1340, height: 860});
const told = gaps => {
  const late = gaps.slice(1).filter(gap => gap > 25).length, total = gaps.reduce((all, gap) => all + gap, 0);
  return `${(gaps.length * 1000 / total).toFixed(2)} a second, ${gaps.length} frames, first ${Math.round(gaps[0])} ms, ${late} late after it, worst after it ${Math.round(Math.max(...gaps.slice(1)))} ms`;
};
try {
  await browser.goto(`http://127.0.0.1:${server.address().port}/examples/billion/index.html?bench&field=/field/`);
  console.log(await browser.evaluate(async () => { while (!window.billion) await new Promise(done => setTimeout(done, 50)); window.own = await window.billion.start(); return window.own.name; }));
  for (let round = 0; round < 12; round++) {
    const nothing = await browser.evaluate(async () => {
      const {device, context, size} = window.own, next = () => new Promise(requestAnimationFrame), gaps = [];
      size(3840, 2160, 0.5);
      const from = await next();
      for (let last = from; last - from < 6000;) {
        const encoder = device.createCommandEncoder();
        encoder.beginRenderPass({colorAttachments: [{view: context.getCurrentTexture().createView(), loadOp: 'clear', clearValue: [0.1, 0.1, 0.1, 1], storeOp: 'store'}]}).end();
        device.queue.submit([encoder.finish()]);
        const now = await next();
        gaps.push(now - last);
        last = now;
      }
      return gaps;
    });
    const walk = await browser.evaluate(async () => {
      const own = window.own;
      // The walk as `measure` has it, its part on the screen alone, and every gap of it.
      own.size(3840, 2160, 0.5);
      own.drawing.stand(own.field.things);
      const next = () => new Promise(requestAnimationFrame), gaps = [], seconds = 6, from = await next();
      let last = from;
      for (let share = 0; share < 1;) {
        own.device.queue.submit([own.frame(own.walk(0.3 + 0.1 * Math.min(1, share)), own.context.getCurrentTexture(), {steady: true}).finish()]);
        const now = await next();
        gaps.push(now - last);
        last = now;
        share = (now - from) / 1000 / seconds;
      }
      return {gaps, errors: own.errors.splice(0)};
    });
    console.log(`round ${round + 1} | nothing drawn: ${told(nothing)}`);
    console.log(`round ${round + 1} | the walk in 4K, a quarter drawn: ${told(walk.gaps)}${walk.errors.length ? ' ' + walk.errors.slice(0, 2) : ''}`);
  }
} finally { await browser.close(); server.close(); }
