// From how far a coarser level may stand for a model, measured on pictures and not wished; and what a row of statues costs with
// its levels and without: what the graphics processor is asked, its time and that of the page, and the bytes that are held.
//
//   node scripts/level-distances.mjs [blink] [gecko] [webkit] [--gpu] [--frames=200]
//
// Fails when a level that takes over changes more than was allowed, when it could have taken over from much nearer, or when the
// levels save nothing. `--gpu` refuses a software rasteriser, whose times say nothing. Without it a tenth more pixels may
// change: such a rasteriser puts some of an edge elsewhere.
import {CHANGED, DISTANCES, FROM, ROW, STEPS, statues} from '../examples/level-distances/statues.mjs';
import {machine} from '../support/machine.mjs';
import {LEDGER, openConsumer} from './support/consumer.mjs';
import {openDisplay, openEngine} from './support/engines.mjs';
import {asked} from './support/stage.mjs';

const {engines, gpu} = asked(), most = gpu ? CHANGED : 1.1 * CHANGED, frames = Number(process.argv.find(name => name.startsWith('--frames='))?.slice(9) ?? (gpu ? 200 : 10)), check = (held, message) => { if (!held) throw new Error(message); };
const consumer = openConsumer('levels'), page = consumer.path('web/examples/level-distances/index.html'), rows = statues(), short = value => typeof value === 'number' && !Number.isInteger(value) ? Number(value.toPrecision(3)) : value;
try {
  for (const engine of engines) {
    const display = engine !== 'blink' && process.platform === 'linux' ? await openDisplay({width: 1400, height: 900}) : null, {origin, close} = await consumer.serve(page);
    let browser;
    try {
      browser = await openEngine(engine, {env: display?.env, headless: engine === 'blink' && !gpu, gpu, width: 1340, height: 860});
      await browser.goto(`${origin}${page}?ledger=${LEDGER}`);
      for (let k = 0; !await browser.evaluate(() => window.levels?.ready ?? false); k++) { check(k < 150, 'the page did not start'); await new Promise(done => setTimeout(done, 100)); }
      const call = (name, ...args) => browser.evaluate((name, args) => window.levels[name](...args), name, args), levels = await call('start', rows), drawnBy = await call('drawnBy');
      if (gpu) check(!/swiftshader|llvmpipe|software|basic render/i.test(drawnBy), 'a graphics processor was asked for: ' + drawnBy);
      const curves = {};
      for (const level of ['medium', 'far']) {
        curves[level] = {}; for (const distance of DISTANCES) curves[level][distance] = await call('changed', 'statue.' + level, distance, STEPS);
        const from = FROM[level], before = DISTANCES[DISTANCES.indexOf(from) - 1];
        for (const distance of DISTANCES) if (distance >= from) check(curves[level][distance].share <= most, `${engine}: at ${distance} m the ${level} level changes ${JSON.stringify(curves[level][distance])}`);
        check(curves[level][before].share > most, `${engine}: the ${level} level could take over from ${before} m`);
      }
      const whole = await call('row', ROW, false, frames), leveled = await call('row', ROW, true, frames);
      check(JSON.stringify(leveled.shown) === JSON.stringify(ROW.map(distance => levels.findLast(({from}) => distance >= from).asset)), engine + ' shows ' + leveled.shown);
      check(leveled.triangles < .5 * whole.triangles && leveled.calls === whole.calls, `${engine}: ${JSON.stringify([whole, leveled])}`);
      if (typeof whole.graphics === 'number' && gpu) check(leveled.graphics < whole.graphics, `${engine}: the levels save no time: ${whole.graphics} and ${leveled.graphics} ms`);
      console.log(JSON.stringify({browser: browser.version, drawnBy, machine: machine().cpu, changed: Object.fromEntries(Object.entries(curves).map(([level, curve]) => [level, Object.fromEntries(Object.entries(curve).map(([distance, {changed}]) => [distance + ' m', changed]))])), row: {whole, leveled}}, (_, value) => short(value)));
    } finally { await browser?.close(); close(); display?.close(); }
  }
  console.log('Levels by distance: OK');
} finally { consumer.remove(); }
process.exit(0);
