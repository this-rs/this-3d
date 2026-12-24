// One scene, every backend (`examples/one-scene`): the same document run by Node, by a native program and by a page, and drawn by
// each way that a page has, against what is worked out on paper and against the pictures of the Rust tracer; then all of it
// again on a page that is asked too much, and that loses its context, its assets and its world on the way.
//
//   node scripts/one-scene-browser.mjs [blink] [gecko] [webkit] [--gpu] [--ways=screen,traced,view]
//
// The package is installed in an empty project, and run from there. `THIS_3D_NATIVE_HOST` is the native program
// (`cargo build -p this-3d-native-world --example one-scene`): without it Node is the one that the pages are held to.
// `--gpu` refuses a software rasteriser. Prints one line for each backend: what holds, and the first place where it parts.
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {axes, wrong} from '../examples/one-scene/by-hand.mjs';
import {MOMENTS, TICKS} from '../examples/one-scene/scene.mjs';
import {ASIDE, hold, judge, unpack} from '../examples/same-picture/witness.mjs';
import {firstDivergence} from '../authoring/world-inspect.js';
import {machine} from '../support/machine.mjs';
import {openConsumer, run} from './support/consumer.mjs';
import {openDisplay, openEngine} from './support/engines.mjs';
import {asked, reference} from './support/stage.mjs';

const {engines, gpu} = asked(), ways = process.argv.find(name => name.startsWith('--ways='))?.slice(7).split(',') ?? ['screen', 'traced', 'view'], host = process.env.THIS_3D_NATIVE_HOST;
const check = (held, message) => { if (!held) throw new Error(message); };
const scenes = reference('same-picture-scenes.json'), tracer = reference('same-picture-tracer.json'), size = [scenes.width, scenes.height], three = Number(JSON.parse(readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8')).packages['node_modules/three'].version.split('.')[1]);
/** The tracer's picture of a moment, and the scene that it is of. */
const drawn = new Map(MOMENTS.map(tick => { const at = scenes.frames.findIndex(({name}) => name === 'one-scene-' + tick); return [tick, {traced: unpack(tracer.frames[at], scenes.unit), scene: scenes.frames[at].scene}]; }));
const apart = (a, b) => Math.max(...a.map((value, at) => Math.abs(value - b[at])));

/** What a run says, held to paper and to the run of reference: the same numbers at every tick, to the last bit. */
function same(told, wanted, who) {
  const off = wrong(told), parts = firstDivergence(wanted.frames, told.frames) ?? firstDivergence(wanted.rays, told.rays);
  check(!off.length, `${who}, by hand: ${off.slice(0, 3).join('; ')}`);
  check(!parts, `${who} parts from Node at tick ${parts?.tick}, ${parts?.path}: ${parts?.a} and ${parts?.b}`);
}
/** Its pictures, held to the tracer's and to the colours of the three axes. */
function shown(pictures, way, who) {
  const rows = MOMENTS.map(tick => {
    const {traced, scene} = drawn.get(tick), row = hold(three, traced, scene, pictures[tick], way, {width: size[0], name: `${who}, tick ${tick}`}), lost = axes(tick, pictures[tick], size).filter(({held}) => !held);
    check(!lost.length, `${who}, tick ${tick}: ${JSON.stringify(lost)}`);
    return row;
  });
  // A picture of another tick is another picture.
  check(judge(drawn.get(12).traced, pictures[240]).beyond.length > ASIDE * size[0] * size[1], who + ': one tick looks like another');
  return {pixels: rows[0].pixels + rows[0].edges, beyond: 0, worst: Math.max(...rows.map(({worst}) => worst)), worstEdge: Math.max(...rows.map(({worstEdge}) => worstEdge))};
}

const consumer = openConsumer('one-scene'), report = {machine: machine(), three, ticks: TICKS, backends: []}, tell = row => { report.backends.push(row); console.log(JSON.stringify(row)); };
try {
  const files = join(consumer.installed, 'web/examples/one-scene'), node = JSON.parse(run(process.execPath, [join(files, 'host.mjs')], consumer.project));
  same(node, node, 'Node'); check(node.refused.tick === 100 && node.refused.untouched, 'a refused batch leaves nothing: ' + JSON.stringify(node.refused));
  // What was written down elsewhere, on another processor maybe.
  for (const {tick, poses} of JSON.parse(readFileSync(join(files, 'moments.json'), 'utf8'))) { const parts = firstDivergence([poses], [node.frames[tick - 1].poses]); check(!parts, `Node here parts at tick ${tick} from what is stored, ${parts?.path}`); }
  tell({backend: `Node ${process.versions.node}, ${process.platform} ${process.arch}`, numbers: 'reference, as stored', refused: node.refused.why});
  if (host) {
    const {spawnSync} = await import('node:child_process'), {stdout, status, stderr} = spawnSync(host, [], {input: readFileSync(join(files, 'native.json')), encoding: 'utf8', maxBuffer: 1 << 28});
    check(status === 0, 'the native host: ' + stderr);
    const {trace, moments} = JSON.parse(stdout), pictures = Object.fromEntries(moments.map(({tick, picture}) => [tick, picture]));
    same(trace, node, 'the native host'); check(trace.refusals.length === 1 && trace.refusals[0].tick === 100, 'the native host refuses once');
    tell({backend: 'native', numbers: 'the same, to the bit', firstDivergence: null, refused: trace.refusals[0].why, picture: shown(pictures, 'view', 'the native tracer')});
  }
  const page = consumer.path('web/examples/one-scene/index.html');
  for (const engine of engines) {
    const display = engine !== 'blink' && process.platform === 'linux' ? await openDisplay() : null, {origin, close} = await consumer.serve(page);
    let browser;
    try {
      browser = await openEngine(engine, {env: display?.env, headless: engine === 'blink' && !gpu, gpu});
      await browser.goto(origin + page);
      for (let k = 0; !await browser.evaluate(() => window.one?.ready ?? false); k++) { check(k < 150, 'the page did not start'); await new Promise(done => setTimeout(done, 100)); }
      // A browser that answers one question at a time is asked whether it is done. What it says is text: a driver has its own way of writing a number, and one of them drops the last digit.
      const play = async options => {
        await browser.evaluate(options => { window.told = null; window.one.run(options).then(told => { window.told = {told: JSON.stringify(told)}; }, error => { window.told = {error: error.stack ?? String(error)}; }); }, options);
        for (let k = 0; ; k++) { const told = await browser.evaluate(() => window.told); if (told?.error) throw new Error(`${engine}, ${JSON.stringify(options)}: ${told.error}`); if (told) return JSON.parse(told.told); check(k < 1200, engine + ' takes too long'); await new Promise(done => setTimeout(done, 100)); }
      };
      for (const way of ways) {
        const who = `${browser.version}, ${way}`, calm = await play({way}), drawnBy = await browser.evaluate(() => window.one.drawnBy());
        if (gpu) check(!/swiftshader|llvmpipe|software|basic render/i.test(drawnBy), 'a graphics processor was asked for: ' + drawnBy);
        same(calm, node, who); const picture = shown(calm.pictures, way, who);
        // Sixty milliseconds more than a frame has, and two other worlds of a hundred bodies; the context lost at one tick, everything else at another.
        const hard = await play({way, stall: 60, crowd: 2, lose: [90, 130]}); same(hard, node, who + ', under load');
        check(hard.handed.most === 5 && hard.handed.frames < TICKS / 3, `${who} was not under load: ${JSON.stringify(hard.handed)}`);
        check(hard.lost.context === true && /catalog/i.test(hard.lost.refused ?? ''), `${who}: ${JSON.stringify(hard.lost)}`);
        shown(hard.pictures, way, who + ', under load'); const off = Math.max(...MOMENTS.map(tick => apart(calm.pictures[tick], hard.pictures[tick])));
        // A graphics processor may draw one picture two ways, by a step or two.
        check(off <= (gpu ? 2 : 0), `${who}: ${off} apart once everything was lost`);
        tell({backend: browser.version, way, drawnBy, numbers: 'the same, to the bit', firstDivergence: null, picture, underLoad: {frames: [calm.handed.frames, hard.handed.frames], ticksInAFrame: hard.handed.most, numbers: 'the same, to the bit', apart: off}});
      }
    } finally { await browser?.close(); close(); display?.close(); }
  }
  console.log(`One scene: OK (${report.backends.length} backends and ways)`);
} finally { consumer.remove(); }
process.exit(0);
