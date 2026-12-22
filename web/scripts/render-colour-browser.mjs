// The scenes of the render contract as a real browser draws them through
// WebGL, mounted by the engine's own path, against two things: the image the
// Rust tracer stores for them (first surfaces, every primitive, instances,
// matte colour, glass) and the law of matter and light worked out apart (point
// and spot lights, shadows, gloss, metals). Each measure has its own
// threshold. Then picking against what is drawn, a lost and restored context,
// what is left alive after dispose, and each effect kind with its fallback.
// No speed is measured or claimed.
//
//   node scripts/render-colour-browser.mjs [blink] [gecko] [webkit] [--gpu] [--only=matter:spot,glass]
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {finishes} from '../examples/render-contract/finishes.mjs';
import {interior, linearToSrgb, litOracle, srgbToLinear} from '../examples/render-contract/lit.mjs';
import {settled} from '../examples/render-contract/lit-generate.mjs';
import {openDisplay, openEngine} from './support/engines.mjs';

const root = fileURLToPath(new URL('..', import.meta.url)), fixture = '/test/fixtures/render-contract.html';
const allowed = path => path === fixture ||
  /^\/(?:src\/[\w.-]+\.js|node_modules\/three\/(?:build|examples\/jsm)\/[\w./-]+\.js)$/.test(path) && !path.includes('..');
const fixtures = name => JSON.parse(readFileSync(new URL('../../crates/optics/tests/fixtures/' + name, import.meta.url), 'utf8'));
const scenes = fixtures('lit-reference-scenes.json'), matters = fixtures('matter-reference.json'), motion = fixtures('perspective-motion.json');
const tracer = fixtures('lit-reference-tracer.json'), {width, height, depthUnit, colourUnit} = tracer, traced = Object.fromEntries(tracer.frames.map(frame => [frame.name, frame]));

// Thresholds, declared per measure. Depth is in metres, colour in sRGB bytes.
// `round` is a cylinder, a capsule, an arrow or a small sphere, which Three
// draws with fewer faces.
const DEPTH = {flat: 1e-4, ball: .02, round: .02};
const COLOUR = {flat: 3.5, ball: 3.5, round: 3.5};
const SILHOUETTE = 6;      // pixels per frame that may differ, all of them on an edge of the reference
const CREASE = 6;          // and that may be a blend of two faces of the same box
const OTHER_SURFACE = .1;  // a depth this far off is another surface, not an inaccuracy
// WebGL against the law, by surface: a wall, a slab that is turned, a ball.
const LAW = {wall: 1, slab: 2, ball: 4}, LAW_ON_METAL = {iron: 20, tin: 12, half: 6};
// What is declared to separate the two renderers, on the slab and on the ball: the largest and the mean distance. The
// tracer's metals mirror the scene, and it does not widen a highlight by the pixel it is seen through.
const APART = {satin: [2, 1, 20, 3], gloss: [2, 1, 45, 4], dense: [2, 1, 50, 6], iron: [170, 6, 180, 40], tin: [55, 3, 50, 25], slag: [2, 1, 4, 1.5], half: [35, 2, 55, 12]};
const FINISH = 3;          // a finish against its formula, at each pixel, in sRGB bytes
const GLASS = {wall: [1, .6], pane: [5, 4.5], ball: [10, 6], sparks: 6};
// A rasteriser may place a vertex a sixteenth of a pixel away from where it is
// (four sub-pixel bits is all the API promises). On a surface seen at a slant
// that moves the sampled point along the depth slope, so depth is allowed
// what an eighth of a pixel of slope can explain, on top of its threshold.
const SUBPIXEL = 1 / 8;

/** Largest depth step to a neighbour of the same surface, in metres per pixel. */
function slope(frame, index) {
  const x = index % width, y = (index - x) / width, id = frame.ids[index];
  let steepest = 0;
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const nx = x + dx, ny = y + dy;
    if (nx < 0 || ny < 0 || nx >= width || ny >= height || frame.ids[ny * width + nx] !== id) continue;
    steepest = Math.max(steepest, Math.abs(frame.depth[ny * width + nx] - frame.depth[index]) * depthUnit);
  }
  return steepest;
}
/** Silhouette, depth and colour of a frame against the tracer's image of it, apart. `kindOf` says what sort of surface an ID is. */
function judge(frame, shot, drawn, encode = linearToSrgb, kindOf = id => id === 3 ? 'ball' : 'flat') {
  const inside = interior(frame.ids, width, height), zero = () => ({flat: 0, ball: 0, round: 0});
  const report = {silhouette: 0, offEdge: 0, depth: 0, colour: 0, creases: 0, judged: 0, worstDepth: zero(), worstFacing: 0, worstColour: zero()};
  const told = (index, k) => encode(frame.colour[3 * index + k] * colourUnit), channels = [0, 1, 2];
  const between = (index, other, slack) => channels.every(k => { const [a, b] = [told(index, k), told(other, k)], value = shot[3 * index + k]; return value >= Math.min(a, b) - slack && value <= Math.max(a, b) + slack; });
  for (let index = 0; index < width * height; index++) {
    const id = frame.ids[index], metres = frame.depth[index] * depthUnit, kind = kindOf(id);
    if (drawn.ids[index] !== id || (id > 0 && Math.abs(drawn.depth[index] - metres) > OTHER_SURFACE)) {
      report.silhouette++;
      if (inside[index]) report.offEdge++;
      continue;
    }
    if (!id || !inside[index]) continue;
    report.judged++;
    const off = Math.abs(drawn.depth[index] - metres), steep = slope(frame, index);
    report.worstDepth[kind] = Math.max(report.worstDepth[kind], off);
    // Where the surface faces the camera there is no slope to hide behind.
    if (kind === 'flat' && steep < 1e-5) report.worstFacing = Math.max(report.worstFacing, off);
    if (off > DEPTH[kind] + SUBPIXEL * steep) report.depth++;
    if (!shot) continue;
    const worst = Math.max(...channels.map(k => Math.abs(shot[3 * index + k] - told(index, k))));
    // Two faces of a box meet within a surface: the pixel on their edge is a blend of both, as at any other edge.
    if (worst > COLOUR[kind] && [1, -1, width, -width].some(step => frame.ids[index + step] === id && between(index, index + step, COLOUR[kind]))) { report.creases++; continue; }
    report.worstColour[kind] = Math.max(report.worstColour[kind], worst);
    if (worst > COLOUR[kind]) report.colour++;
  }
  return report;
}
/** Colour of a frame against the law, by surface: the largest and the mean distance, in sRGB bytes. */
function against(oracle, shot) {
  const good = settled(oracle, width, height), inside = interior(oracle.ids, width, height), names = ['wall', 'slab', 'ball'], rows = Object.fromEntries(names.map(name => [name, {pixels: 0, worst: 0, mean: 0}]));
  const edge = {pixels: 0, off: 0};
  for (let index = 0; index < width * height; index++) {
    if (!inside[index] || !oracle.ids[index]) continue;
    const worst = Math.max(...[0, 1, 2].map(k => Math.abs(shot[3 * index + k] - linearToSrgb(oracle.rgb[index][k]))));
    // Next to the edge of a shadow, which WebGL blurs over the texels of its map.
    if (!good[index]) { edge.pixels++; if (worst > 8) edge.off++; continue; }
    const row = rows[names[oracle.ids[index] - 1]];
    row.pixels++; row.worst = Math.max(row.worst, worst); row.mean += worst;
  }
  for (const row of Object.values(rows)) row.mean /= row.pixels;
  return {...rows, edge};
}
const tidy = value => JSON.parse(JSON.stringify(value, (key, item) => typeof item === 'number' && !Number.isInteger(item) ? Number(item.toPrecision(3)) : item));

// The parts: motion, matte, matter, glass, context, effects, finishes; `matter:spot` is one scene of a part.
const only = process.argv.find(name => name.startsWith('--only='))?.slice(7).split(',');
const wants = (part, name) => !only || only.some(asked => asked === part || (name === undefined ? asked.startsWith(part + ':') : asked === part + ':' + name));

async function witness(engine, gpu) {
  const linux = process.platform === 'linux', display = engine !== 'blink' && linux ? await openDisplay() : null;
  const server = createServer(async (req, res) => {
    const {pathname} = new URL(req.url, 'http://127.0.0.1');
    try {
      if (req.method !== 'GET' || !allowed(pathname)) throw new Error('not served');
      const body = await readFile(resolve(root, '.' + pathname));
      res.writeHead(200, {'Content-Type': pathname === fixture ? 'text/html' : 'text/javascript',
        'Content-Security-Policy': "default-src 'none'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; img-src blob: data:; base-uri 'none'"}).end(body);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok));
  let browser;
  try {
    browser = await openEngine(engine, {env: display?.env, headless: engine === 'blink' && !gpu, gpu});
    await browser.goto(`http://127.0.0.1:${server.address().port}${fixture}`);
    const text = () => browser.evaluate(() => document.getElementById('result').textContent);
    for (let k = 0; await text() !== 'ready'; k++) { if (k > 150) throw new Error('The fixture did not start: ' + await text()); await new Promise(done => setTimeout(done, 100)); }
    const call = (method, ...args) => { if (process.env.TRACE) console.error('call', method); return browser.evaluate((name, list) => window.renderContract[name](...list), method, args); };
    const baseline = await call('live');
    const rows = [], shots = [];
    let gpuName;

    // 1. The first surfaces of the contract's five frames, as the camera moves and between two clip planes.
    if (wants('motion')) for (const {name, scene, ids, depth} of motion.frames) {
      const drawn = await call('surfaces', scene, width, height), report = judge({ids: ids.join('').split('').map(Number), depth: depth.flat()}, null, drawn);
      rows.push({frame: name, ...report});
      assert.ok(report.silhouette <= SILHOUETTE && report.offEdge === 0, `${name} silhouette: ${JSON.stringify(report)}`);
      assert.equal(report.depth, 0, `${name} depth: ${JSON.stringify(report.worstDepth)}`);
    }

    // 2. Silhouette, depth and colour of the matte frames and of every primitive, each on its own threshold; and picking finds what is drawn.
    if (wants('matte')) for (const {name, scene} of [...scenes.frames, scenes.kinds]) {
      const shot = await call('mount', scene, width, height), drawn = await call('surfaces', scene, width, height, {picks: true});
      assert.equal(shot.lost, false);
      gpuName = shot.renderer;
      const flat = new Set([1, 2, 3, 4, 5, 6, 7, 10, 16]), report = judge(traced[name], shot.pixels, drawn, linearToSrgb, name === 'kinds' ? id => flat.has(id) ? 'flat' : 'round' : undefined);
      // Drawn by WebGL and found by a ray at the centre of the same pixel: the same node, the same instance.
      const inside = interior(drawn.ids, width, height), missed = drawn.picks.flatMap((id, k) => id === drawn.ids[k] ? [] : [k]);
      rows.push({frame: name, ...report, picked: width * height - missed.length});
      shots.push({pixels: shot.pixels, drawn, silhouette: report.silhouette});
      assert.ok(report.silhouette <= SILHOUETTE && report.offEdge === 0, `${name} silhouette: ${JSON.stringify(report)}`);
      assert.equal(report.depth, 0, `${name} depth: ${JSON.stringify(report.worstDepth)}`);
      assert.ok(report.worstFacing <= DEPTH.flat, `${name}: a face seen head-on is within ${DEPTH.flat} m`);
      assert.ok(report.colour === 0 && report.creases <= CREASE, `${name} colour: ${JSON.stringify(report)}`);
      assert.ok(report.judged > 400, name + ': every node has interior pixels that are judged');
      assert.ok(missed.length <= SILHOUETTE && missed.every(k => !inside[k]), `${name}: picking finds another surface than the one drawn, at ${JSON.stringify(missed.slice(0, 8))}`);
      if (name === 'kinds') assert.ok([2, 3, 4, 5, 6, 7, 12, 13, 14, 15].every(id => drawn.picks.filter(found => found === id).length > 3), 'every instance is drawn and picked');
    }
    if (gpu) assert.doesNotMatch(gpuName, /swiftshader|llvmpipe|software|basic render/i, 'a graphics processor was asked for');
    if (wants('matte')) {
      // The measures are not vacuous, and they are separate.
      const asLinear = judge(traced['lit-2'], shots[1].pixels, shots[1].drawn, value => 255 * Math.min(1, Math.max(0, value)));
      assert.ok(asLinear.colour > asLinear.judged * .9 && asLinear.depth === 0 && asLinear.silhouette === shots[1].silhouette,
        'bytes read without the sRGB transfer fail on colour alone: ' + JSON.stringify(asLinear));
      const otherFrame = judge(traced['lit-0'], shots[1].pixels, shots[1].drawn);
      assert.ok(otherFrame.offEdge > 20, 'the other frame fails on silhouette: ' + JSON.stringify(otherFrame));
    }

    // 3. A lamp, a spot, a shadow, then one kind of matter after another, against the law; and what separates the two renderers.
    const laws = [];
    for (const {name, scene} of matters.frames.filter(frame => wants('matter', frame.name))) {
      const shot = await call('mount', scene, width, height), {edge, ...law} = against(litOracle(scene, width, height, {}, {pixels: true}), shot.pixels);
      const {slab, ball} = against(litOracle(scene, width, height, {}, {mirror: true}), shot.pixels), row = {frame: name, ...law, ...(edge.pixels ? {edge} : {}), apart: {slab, ball}};
      laws.push(row);
      for (const [surface, most] of Object.entries({...LAW, ball: LAW_ON_METAL[name] ?? LAW.ball})) assert.ok(law[surface].worst <= most && law[surface].pixels > 90, `${name}, the ${surface} against the law: ${JSON.stringify(law[surface])}, at most ${most}`);
      if (name === 'shadow') {
        // Hard in the tracer, blurred in WebGL: only the pixels next to its edge may differ.
        assert.ok(edge.pixels > 60 && edge.off < edge.pixels / 2, 'the edge of the shadow: ' + JSON.stringify(edge));
        const without = structuredClone(scene); for (const light of without.lights) delete light.castsShadow, delete light.shadowExtent;
        const bare = against(litOracle(scene, width, height, {}, {pixels: true}), (await call('mount', without, width, height)).pixels);
        assert.ok(bare.wall.worst > 60, 'without a shadow the wall is another picture: ' + JSON.stringify(bare.wall));
      }
      if (APART[name]) for (const [k, [what, value]] of Object.entries(Object.entries({'slab, most': slab.worst, 'slab, mean': slab.mean, 'ball, most': ball.worst, 'ball, mean': ball.mean})))
        assert.ok(value <= APART[name][k], `${name} drawn by the two renderers, ${what}: ${value}, declared ${APART[name][k]}`);
    }
    if (wants('matter', 'iron')) {
      // One matter is not another: iron against the law of tin.
      const [iron, tin] = ['iron', 'tin'].map(name => matters.frames.find(frame => frame.name === name).scene);
      const mistaken = against(litOracle(tin, width, height, {}, {pixels: true}), (await call('mount', iron, width, height)).pixels);
      assert.ok(mistaken.slab.mean > 10, 'iron is not tin: ' + JSON.stringify(mistaken.slab));
    }

    // 4. Clear glass, for which there is no short law: the two renderers against each other.
    const glass = {wall: {pixels: 0, worst: 0, mean: 0}, pane: {pixels: 0, worst: 0, mean: 0}, ball: {pixels: 0, worst: 0, mean: 0}, sparks: 0};
    if (wants('glass')) {
      const frame = traced.glass, inside = interior(frame.ids, width, height), {pixels} = await call('mount', scenes.glass.scene, width, height);
      for (let index = 0; index < width * height; index++) {
        const row = glass[['wall', 'pane', 'ball'][frame.ids[index] - 1]];
        if (!row || !inside[index]) continue;
        const signed = [0, 1, 2].map(k => pixels[3 * index + k] - linearToSrgb(frame.colour[3 * index + k] * colourUnit)), worst = Math.max(...signed.map(Math.abs));
        // A lamp in the glass is smaller than a pixel: WebGL widens it until it shows.
        if (row === glass.ball && Math.min(...signed) > 10) { glass.sparks++; continue; }
        row.pixels++; row.worst = Math.max(row.worst, worst); row.mean += worst;
      }
      for (const name of ['wall', 'pane', 'ball']) {
        const row = glass[name]; row.mean /= row.pixels;
        assert.ok(row.pixels > 90 && row.worst <= GLASS[name][0] && row.mean <= GLASS[name][1], `glass, the ${name}: ${JSON.stringify(row)}, declared ${GLASS[name]}`);
      }
      assert.ok(glass.sparks > 0 && glass.sparks <= GLASS.sparks, 'the lamp shows in the glass: ' + glass.sparks);
    }

    if (wants('context')) {
      // 5. A lost context, for real, then restored: the same bytes again.
      const again = await call('mount', scenes.frames[1].scene, width, height), before = await call('capture');
      if (shots[1]) assert.deepEqual(again.pixels, shots[1].pixels, 'the same scene mounted after all the others is the same frame');
      const loss = await call('loseAndRestore');
      assert.deepEqual(loss, {during: true, after: false});
      const after = await call('capture');
      assert.deepEqual(after.pixels, before.pixels, 'the frame after the restored context is the frame before the loss');
      assert.deepEqual(before.pixels, again.pixels, 'and rendering twice gives the same frame');
    }

    // 6. Nothing is left alive after dispose, mount after mount: not a scene's objects, not the renderer's own.
    const nothingAlive = {buffers: 0, textures: 0, programs: 0, shaders: 0, framebuffers: 0, renderbuffers: 0, vertexArrays: 0}, cycles = [];
    await call('dispose');
    assert.deepEqual(baseline, nothingAlive, 'nothing exists before the first mount');
    if (wants('context')) {
      const emptied = await call('live');
      for (let cycle = 0; cycle < 12; cycle++) {
        await call('mount', scenes.frames[cycle % 2].scene, width, height);
        const busy = await call('live');
        await call('dispose');
        cycles.push({busy, idle: await call('live')});
      }
      assert.ok(cycles[0].busy.buffers > 0 && cycles[0].busy.programs > 0 && cycles[0].busy.vertexArrays > 0, 'the count sees the scene: ' + JSON.stringify(cycles[0].busy));
      for (const {idle} of cycles) assert.deepEqual(idle, cycles[0].idle, 'what stays after dispose does not grow');
      assert.deepEqual(cycles[0].idle, nothingAlive);
      assert.deepEqual(emptied, nothingAlive, 'the same after a lost context');
    }

    // 7. Each effect kind draws on its own fixture, and its fallback is the scene without it.
    const {base, cases, seconds} = scenes.effects, effects = [];
    const view = async scene => {
      await call('mount', scene, width, height);
      await call('capture', seconds / 3);
      await call('move', 'ball', 1);
      await call('capture', 2 * seconds / 3);
      await call('move', 'ball', 1);
      const shot = await call('capture', seconds);
      await call('dispose');
      return shot.pixels;
    };
    const changed = (a, b) => { let n = 0; for (let i = 0; i < a.length; i += 3) if (Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2])) > 8) n++; return n; };
    if (wants('effects')) {
      const plain = await view(base);
      assert.deepEqual(await view(base), plain, 'the base scene is the same frame twice');
      // What one scene leaves on the context must not show in the next: a trail ends on blended, depth-less draws.
      if (wants('effects', 'trails')) await view({...base, effects: [cases.find(item => item.kind === 'trails').effect]});
      assert.deepEqual(await view(base), plain, 'a scene mounted after a scene with a trail is drawn the same');
      for (const {kind, effect} of cases.filter(item => wants('effects', item.kind))) {
        const on = changed(await view({...base, effects: [effect]}), plain);
        const off = await view({...base, effects: [{...effect, enabled: false}]});
        effects.push({kind, pixels: on});
        assert.ok(on >= 20, `${kind} draws: ${on} pixels changed`);
        assert.deepEqual(off, plain, kind + ' disabled is the scene without it, byte for byte');
        assert.deepEqual(await call('live'), nothingAlive, kind + ' leaves nothing alive');
      }
    }

    // 8. What a scene adds around its surfaces, each on its own scene: against its formula, or what must hold of the whole picture.
    const finished = [], mean = list => list.reduce((a, b) => a + b, 0) / list.length;
    for (const {name, scene, drawn, empty} of finishes().filter(finish => wants('finishes', finish.name))) {
      // Without a formula one looks closer: what is next to an edge is more than a pixel.
      const [w, h] = drawn ? [width, height] : [4 * width, 4 * height], {environment, post, ...bare} = scene, row = {finish: name};
      const without = (await call('mount', bare, w, h)).pixels, {pixels} = await call('mount', scene, w, h), oracle = litOracle(bare, w, h), good = settled(oracle, w, h);
      const places = good.flatMap((value, k) => value ? [k] : []), signed = places.flatMap(at => [0, 1, 2].map(k => pixels[3 * at + k] - without[3 * at + k]));
      row.changed = changed(pixels, without);
      if (drawn) {
        const nothing = interior(oracle.ids, w, h).map((inside, k) => inside && oracle.ids[k] === 0);
        let worst = 0, judged = 0, skies = 0;
        for (let index = 0; index < w * h; index++) {
          const pixel = {linear: oracle.rgb[index], depth: oracle.depth[index], at: [(index % w + .5) / w, 1 - ((index / w | 0) + .5) / h], ...oracle.seen[index]};
          const colour = good[index] ? drawn(pixel) : nothing[index] ? empty?.(pixel) : null;
          if (!colour) continue;
          if (nothing[index]) skies++; else judged++;
          worst = Math.max(worst, ...[0, 1, 2].map(k => Math.abs(pixels[3 * index + k] - colour[k])));
        }
        Object.assign(row, {worst, judged, ...(empty ? {skies} : {})});
        assert.ok(judged > 600 && worst <= FINISH && (!empty || skies > 200), `${name} against its formula: ${JSON.stringify(row)}`);
        assert.ok(row.changed > 150, `${name} changes the picture: ${row.changed} pixels`);
      } else if (name === 'agx') {
        // A film's answer to light: brighter stays brighter, and nothing is burnt out.
        const steps = places.map(k => [Math.max(...oracle.rgb[k]), Math.max(...pixels.slice(3 * k, 3 * k + 3))]).sort((a, b) => a[0] - b[0]);
        Object.assign(row, {darkest: steps[0][1], brightest: steps.at(-1)[1]});
        assert.ok(row.changed > 5000 && steps.at(-1)[1] < 250 && steps.at(-1)[1] > steps[0][1] + 40, 'agx: ' + JSON.stringify(row));
      } else if (name === 'grain') {
        // Noise of a tenth of the range either way, that leaves the mean, stays for one moment and not for another.
        const again = (await call('capture', 0)).pixels, later = (await call('capture', .37)).pixels;
        Object.assign(row, {mean: mean(signed), spread: Math.sqrt(mean(signed.map(value => value * value)))});
        assert.ok(Math.abs(row.mean) < 1 && Math.abs(row.spread - .2 * 255 / Math.sqrt(12)) < 1.5, 'grain: ' + JSON.stringify(row));
        assert.deepEqual(again, pixels, 'the grain of one moment is always the same'); assert.ok(changed(later, pixels) > 5000, 'and another at another');
      } else if (name === 'outline') {
        const red = k => pixels[3 * k] > 150 && pixels[3 * k + 1] < 110;
        Object.assign(row, {inside: places.filter(red).length, onEdge: good.filter((value, k) => !value && red(k)).length, away: Math.max(...signed.filter((_, k) => !red(places[k / 3 | 0])).map(Math.abs))});
        assert.ok(row.onEdge > 150 && row.inside < row.onEdge / 3, 'the outline is on the edges: ' + JSON.stringify(row));
      } else if (name === 'bloom') {
        Object.assign(row, {least: Math.min(...signed), most: Math.max(...signed)});
        assert.ok(row.least >= -2 && row.most > 25 && row.changed > 5000, 'bloom adds light and takes none: ' + JSON.stringify(row));
      } else if (name === 'ssao') {
        // The floor is darker next to the ball that stands on it than far from it, and nothing is brighter. The ball touches the floor at the 81st row.
        const floor = places.filter(k => oracle.ids[k] === 2), far = k => Math.hypot(k % w - w / 2, (k / w | 0) - 81), change = list => mean(list.map(k => pixels[3 * k + 1] - without[3 * k + 1]));
        Object.assign(row, {most: Math.max(...signed), beside: change(floor.filter(k => far(k) < 14)), away: change(floor.filter(k => far(k) > 50))});
        assert.ok(row.most <= 2 && row.beside < -6 && Math.abs(row.away) < 1, 'occlusion darkens where things meet: ' + JSON.stringify(row));
      } else if (name === 'dof') {
        // Light is moved about, not made: the picture is as bright. What is in focus is as sharp as before, what is behind is not.
        const sharp = (image, x, y) => Math.max(...[-2, -1, 0, 1].map(k => Math.abs(image[3 * ((y + k + 1) * w + x) + 1] - image[3 * ((y + k) * w + x) + 1]))), horizon = [...Array(h).keys()].find(y => oracle.ids[y * w + 30] === 2);
        Object.assign(row, {light: mean(pixels.map(srgbToLinear)) / mean(without.map(srgbToLinear)), behind: sharp(pixels, 30, horizon) / sharp(without, 30, horizon)});
        assert.ok(Math.abs(row.light - 1) < .01 && row.behind < .6, 'depth of field: ' + JSON.stringify(row));
      } else if (name === 'motionBlur') {
        // Nothing has moved yet: the picture. Then the ball leaves a ghost where it was.
        const still = Math.max(...signed.map(Math.abs));
        await call('move', 'ball', 2);
        const after = (await call('capture', .1)).pixels, centre = 3 * (w * 62 + w / 2), blue = [without, after].map(image => image[centre + 2] - image[centre]);
        Object.assign(row, {still, ghost: blue[1] / blue[0]});
        assert.ok(still <= 2 && blue[0] > 40 && row.ghost > .3, 'the ball leaves a ghost: ' + JSON.stringify({row, blue}));
      }
      await call('dispose');
      assert.deepEqual(await call('live'), nothingAlive, name + ' leaves nothing alive');
      finished.push(row);
    }
    if (only) console.log(JSON.stringify(tidy({only, frames: rows, laws, effects, finished})));
    else console.log(JSON.stringify(tidy({browser: browser.version, renderer: gpuName, platform: `${process.platform} ${process.arch}`, frames: rows, laws, glass, lostAndRestored: true,
      mounts: cycles.length, alive: {busy: cycles[0].busy, idle: cycles[0].idle}, effects, finished})));
    console.log(`Render colour browser check: OK (${browser.version})`);
  } finally {
    await browser?.close(); display?.close();
    await new Promise(done => server.close(done));
  }
}
const gpu = process.argv.includes('--gpu'), wanted = process.argv.slice(2).filter(name => !name.startsWith('--'));
for (const engine of wanted.length ? wanted : ['blink']) await witness(engine, gpu);
process.exit(0);
