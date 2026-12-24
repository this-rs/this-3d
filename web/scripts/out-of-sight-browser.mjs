// What is out of sight is not drawn, and nothing that is in sight is left out, in the real browsers of this machine: a scene all
// around an eye, twelve ways to look and three moments, each drawn as it is and again with nothing left out.
//
//   node scripts/out-of-sight-browser.mjs [blink] [gecko] [webkit] [--gpu] [--out=DIR]
//
// `--out` keeps one way to look, as it is and with the corners that Three alone leaves out.
import {createHash} from 'node:crypto';
import {mkdirSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {SECTORS, TICKS} from '../examples/out-of-sight/around.mjs';
import {leafAsset} from '../test/fixtures/rig-glb.mjs';
import {openConsumer} from './support/consumer.mjs';
import {openDisplay, openEngine} from './support/engines.mjs';
import {asked} from './support/stage.mjs';

const {engines, gpu} = asked(), out = process.argv.find(option => option.startsWith('--out='))?.slice(6), check = (held, message) => { if (!held) throw new Error(message); };
// The same sheet twice: drawn out by a bone, and bowed by a shape while its bone turns.
const sheet = (id, {bytes, license, provenance}) => ({id, glb: bytes.toString('base64'), sha256: createHash('sha256').update(bytes).digest('hex'), license, provenance}), rows = [sheet('out', leafAsset(6)), sheet('bow', leafAsset(0, true, true))];
const consumer = openConsumer('sight'), page = consumer.path('web/examples/out-of-sight/index.html');
try {
  for (const engine of engines) {
    const display = engine !== 'blink' && process.platform === 'linux' ? await openDisplay({width: 800, height: 600}) : null, {origin, close} = await consumer.serve(page);
    let browser;
    try {
      browser = await openEngine(engine, {env: display?.env, headless: engine === 'blink' && !gpu, gpu, width: 700, height: 500});
      await browser.goto(origin + page);
      for (let k = 0; !await browser.evaluate(() => window.sight?.ready ?? false); k++) { check(k < 150, 'the page did not start'); await new Promise(done => setTimeout(done, 100)); }
      const call = (name, ...args) => browser.evaluate((name, args) => window.sight[name](...args), name, args), ways = [...Array(SECTORS).keys()].flatMap(sector => TICKS.map(tick => [sector, tick]));
      // With the shadows, the pictures; without them, one draw is one mesh.
      const meshes = await call('open', rows, {shadows: true}), drawnBy = await call('drawnBy');
      if (gpu) check(!/swiftshader|llvmpipe|software|basic render/i.test(drawnBy), 'a graphics processor was asked for: ' + drawnBy);
      for (const [sector, tick] of ways) { const {apart} = await call('look', sector, tick); check(apart === 0, `${engine}: ${apart} pixels are missing towards ${30 * sector} degrees at tick ${tick}`); }
      // The witness sees what goes missing with the spheres that Three goes by: narrower round what is turned inside something long,
      // which nothing moves, and those of the first tick round what a clip moves.
      const lost = async ways => { let count = 0; for (const [sector, tick] of ways) count += (await call('look', sector, tick)).apart > 0; return count; };
      const keep = async name => { if (out) { mkdirSync(out, {recursive: true}); writeFileSync(join(out, `${engine}-${name}.png`), Buffer.from((await call('picture', 0)).split(',')[1], 'base64')); } };
      await call('look', 0, 0); await keep('in-sight'); await call('narrow', true); await keep('as-three-has-it');
      const cut = await lost(ways.filter(([, tick]) => !tick)); await call('narrow', false);
      check(cut === SECTORS, `${engine}: a corner that Three leaves out is not seen to be missing: ${cut} of ${SECTORS}`);
      await call('look', 0, 0); await call('freeze'); const missing = await lost(ways);
      check(missing > SECTORS, engine + ': what Three leaves out is not seen to be missing: ' + missing);
      await call('close'); await call('open', rows, {shadows: false});
      const calls = [];
      for (const [sector, tick] of ways) {
        const told = await call('look', sector, tick); calls.push(told.calls);
        check(told.all === meshes && told.apart === 0 && told.inSight <= told.calls && told.calls <= told.perhaps + 6 && told.calls < meshes / 2, `${engine}, towards ${30 * sector} degrees at tick ${tick}: ${JSON.stringify(told)}`);
      }
      await call('close');
      console.log(JSON.stringify({browser: browser.version, drawnBy, meshes, calls: [Math.min(...calls), Math.max(...calls)], pictures: ways.length, missingByThree: {moved: missing, turned: cut}}));
    } finally { await browser?.close(); close(); display?.close(); }
  }
  console.log('Out of sight: OK');
} finally { consumer.remove(); }
process.exit(0);
