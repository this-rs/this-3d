// The box of sand in the real browsers of this machine: after the same steps the same bits as in Node, the drawn ground at the
// height that the numbers say, nothing lost; and what a step takes, held to a limit on the machine that `LIMIT` names.
//
//   node scripts/sandbox-browser.mjs [blink] [gecko] [webkit] [--gpu] [--node]
import {cpus} from 'node:os';
import {TICKS, openSandbox} from '../examples/sandbox/scene.mjs';
import {openConsumer} from './support/consumer.mjs';
import {openDisplay, openEngine} from './support/engines.mjs';
import {asked} from './support/stage.mjs';

// Milliseconds for a step of 6,144 cells and three bodies, half of the time and nineteen times out of twenty: fixed on 24 December
// 2026, before that machine had run it. A runtime that has just been started, and is still making the code fast, went beyond the
// second one there (6.2, then 8.2): its first box is held to a frame since, `first`, and the next one to what was written.
const LIMIT = {machine: /^Apple M1/, middle: 3, late: 6, first: 1000 / 60};
const {engines, gpu} = asked(), check = (held, message) => { if (!held) throw new Error(message); }, named = LIMIT.machine.test(cpus()[0].model), round = value => Math.round(100 * value) / 100;
const within = (who, {first, middle, late}) => { if (named) check(first <= LIMIT.first && middle <= LIMIT.middle && late <= LIMIT.late, `${who}: ${round(middle)} and ${round(late)} ms a step, for ${LIMIT.middle} and ${LIMIT.late}, and ${round(first)} at first, for ${round(LIMIT.first)}`); };
const told = ({first, middle, late}) => ({first: round(first), middle: round(middle), late: round(late)});

/** A box from its first step to its last: its numbers at each stop, and what its steps took. */
async function through() {
  const box = await openSandbox(), digests = [], took = [];
  for (const stop of stops) { while (box.world.tick < stop) { const since = performance.now(); box.step(); took.push(performance.now() - since); } digests.push(box.digest()); }
  took.sort((a, b) => a - b); check(Math.abs(box.missing()) < 1e-10, 'Node lost ' + box.missing()); box.close();
  return {digests, middle: took[TICKS >> 1], late: took[Math.floor(.95 * TICKS)]};
}
const stops = [120, 240, TICKS], {digests: expected, late: first} = await through(), again = await through(), node = {...again, first};
check(again.digests.join() === expected.join(), 'another box has other numbers'); within('Node', node);
console.log(JSON.stringify({backend: 'node ' + process.version, processor: cpus()[0].model, digests: expected, ...told(node)}));
if (!process.argv.includes('--node')) {
  const consumer = openConsumer('sandbox'), page = consumer.path('web/examples/sandbox/index.html');
  try {
    for (const engine of engines) {
      const display = engine !== 'blink' && process.platform === 'linux' ? await openDisplay({width: 800, height: 600}) : null, {origin, close} = await consumer.serve(page);
      let browser;
      try {
        browser = await openEngine(engine, {env: display?.env, headless: engine === 'blink' && !gpu, gpu, width: 700, height: 500});
        await browser.goto(origin + page + '?held');
        for (let k = 0; !await browser.evaluate(() => window.sandbox?.ready ?? false); k++) { check(k < 150, 'the page did not start'); await new Promise(done => setTimeout(done, 100)); }
        await browser.evaluate(() => window.sandbox.open({}));
        const call = (name, ...args) => browser.evaluate((name, args) => window.sandbox.page[name](...args), name, args), drawnBy = await call('drawnBy'), rows = [];
        if (gpu) check(!/swiftshader|llvmpipe|software|basic render/i.test(drawnBy), 'a graphics processor was asked for: ' + drawnBy);
        for (const [k, stop] of stops.entries()) {
          const told = await call('run', stop - (stops[k - 1] ?? 0)), heights = await call('heights'); rows.push(told);
          check(told.digest === expected[k], `${engine}: ${told.digest} after ${stop} steps, ${expected[k]} in Node`); check(Math.abs(told.missing) < 1e-10, engine + ' lost ' + told.missing);
          // A grey is a sixty-thousandth of the height; what is left is the slope inside a cell, cut in triangles.
          check(heights.bare === 0 && heights.apart < .02, `${engine}: the picture is ${heights.apart} m off at ${heights.where}, ${heights.bare} pixels are bare`); told.apart = heights.apart;
        }
        await call('resize', 640, 360); await call('show'); await call('close');
        // Another one in the same page, which has made its code fast by now.
        await browser.evaluate(() => window.sandbox.open({})); const next = [];
        for (const [k, stop] of stops.entries()) { const row = await call('run', stop - (stops[k - 1] ?? 0)); next.push(row); check(row.digest === expected[k], `${engine}: ${row.digest} after ${stop} steps of another box, ${expected[k]} in Node`); }
        const most = (rows, name) => Math.max(...rows.map(row => row[name])), cost = {first: most(rows, 'late'), middle: most(next, 'middle'), late: most(next, 'late')}; if (gpu) within(browser.version, cost);
        await call('close');
        console.log(JSON.stringify({browser: browser.version, drawnBy, digests: rows.map(({digest}) => digest), ...told(cost), apart: rows.map(({apart}) => round(1e3 * apart) + ' mm')}));
      } finally { await browser?.close(); close(); display?.close(); }
    }
    console.log('A box of sand: OK');
  } finally { consumer.remove(); }
}
process.exit(0);
