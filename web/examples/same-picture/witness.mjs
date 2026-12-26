// The same document, the same picture: what a browser draws of the scenes of `scenes.mjs` held against what the Rust tracer
// drew of them, on every pixel. No pixel is set aside: where a small step to the side shows something else (the edge of a
// surface, of a texel, of a shadow) the tracer says how far that goes, and WebGL has to be within it.
//
// Three ways are held to it: the materials of Three, the same surfaces `traced` (`rays-three.js`), and the view that has no
// Three (`optics-gpu.js`), which is what Rust draws with a graphics processor.
//
// It draws nothing itself: `call(name, ...args)` asks a stage (`../render-contract/stage.mjs`).
//
// Bytes of sRGB. `strict` is the most that a pixel may be out by and pass, `edge` the same where two faces meet: a browser
// blends there what each of them is at the centre of the pixel, though it stops before, and one edge in a hundred, or two of
// a small picture, may be of another face, where a rasteriser put a corner a sixteenth of a pixel away. `middle` is the median
// distance on the surfaces, all pixels counted, and on the sky where there is more to it than one colour.
//
// Clouds are carved out of a noise whose hash is taken in single precision: a graphics processor that rounds it another way
// moves the edge of a bright one by a hair, which is up to four bytes. And one of the sixteen facets that a pixel looks through
// a rough body by may leave it by the next side, for the same reason: up to eight. A contour tells a step from none, twenty times
// as sharply as it rises, in light that the finishes before it kept in half precision: up to two. A rim follows how much a round
// side is turned away, at the very place where triangles stand for it: up to eight. A soft shadow on what is hollow and leans is
// cut as the parts of its map are: up to four.
const CLOUDS = {strict: 4}, FACETS = {strict: 8}, STEPS = {strict: 2}, RIMS = {strict: 8}, PARTS = {strict: 4};
const SINCE_186 = {strict: 2, edge: 24, stray: .01, middle: .5, on: {'sky-day': CLOUDS, 'sky-day-away': CLOUDS, 'sky-evening': CLOUDS, 'clear-rough': FACETS, 'clear-rough-capsule': FACETS, 'effect-rims': RIMS, 'effect-rims-level': RIMS, 'effect-shells': RIMS, 'effect-shell-of-an-arrow': RIMS, 'asset-rims': RIMS, 'shade-soft-leans': PARTS}};
// Before its version 186 Three diffused what a surface mirrors, and lost what the facets of a rough metal send one another:
// it did not draw the same picture, and what follows is declared, not wanted. A rim is out by that and by its own eight.
const RIMS_BEFORE = {strict: 12}, BEFORE_186 = {strict: 8, edge: 24, stray: .01, middle: 4, on: {matters: {strict: 38}, 'lit-by-day': {strict: 12}, 'lit-metal': {strict: 18}, 'lit-metal-by-day': {strict: 26}, 'effect-rims': RIMS_BEFORE, 'effect-rims-level': RIMS_BEFORE, 'effect-shells': RIMS_BEFORE, 'effect-shell-of-an-arrow': RIMS_BEFORE, 'asset-rims': RIMS_BEFORE}};
// The law of rays is the tracer's own, whatever the version of Three: a byte of rounding. Where triangles stand for a round
// side they stop before it, as above; a view has none, and its edges are where the tracer's are.
const TRACED = {strict: 1, edge: 24, stray: .01, middle: .5, on: {'sky-day': CLOUDS, 'sky-day-away': CLOUDS, 'sky-evening': CLOUDS, 'finish-contour': STEPS, 'finish-all': STEPS}}, VIEWED = {...TRACED, edge: 1, stray: 0};
/** What a frame may be out by: drawn by the materials of Three, `traced`, or by the `view` that has no Three. */
export const limitsOf = (three, name, way = 'screen') => { const {on, ...limits} = way === 'traced' ? TRACED : way === 'view' ? VIEWED : three < 186 ? BEFORE_186 : SINCE_186; return {...limits, ...on[name]}; };

/** The share of a picture that is another one a column and a row aside, at least. */
export const ASIDE = .05;
/** Finishes that change nothing: a scene that is drawn `again` goes through the passes that come after a picture, and stays the same. */
const NOTHING = {grading: {}, vignette: {strength: 0}};
/** The scenes whose context is lost, with the light of their skies, and the skies by formula that Three has a dome of its own for. */
const LOST = ['lit-by-slope', 'mirror-by-day'], THEIRS = ['sky-day', 'sky-day-away', 'sky-evening'];

function ok(condition, message) { if (!condition) throw new Error(message); }
const numbers = text => Array.from({length: text.length / 3}, (_, k) => Number.parseInt(text.slice(3 * k, 3 * k + 3), 16));
/** A stored frame of the tracer: surfaces, colours in bytes, the bounds of each pixel, and where faces meet. */
export function unpack(frame, unit) {
  const ids = frame.ids.match(/../g).map(text => Number.parseInt(text, 16)), colour = numbers(frame.colour).map(value => value * unit), low = [...colour], high = [...colour], wide = numbers(frame.wide), loose = new Set();
  for (let k = 0; k < wide.length; k += 7) {
    loose.add(wide[k]);
    for (let c = 0; c < 3; c++) { low[3 * wide[k] + c] = wide[k + 1 + 2 * c] * unit; high[3 * wide[k] + c] = wide[k + 2 + 2 * c] * unit; }
  }
  return {name: frame.name, ids, colour, low, high, loose, edges: new Set(numbers(frame.edges))};
}
/** A picture of that width, a column and a row aside. */
export const moved = (pixels, width) => Array.from(pixels, (_, at) => pixels[at + 3 * (width + 1)] ?? 0);
/** Whether there is more to the background of a scene than one colour. */
export const skied = scene => (scene.environment?.sky?.mode ?? 'gradient') !== 'color' && !!scene.environment?.sky;
/** How far each pixel is out of its bounds, and what that makes of a frame. */
export function judge(traced, pixels, {strict, edge} = SINCE_186, everywhere = false) {
  const channels = [0, 1, 2], middle = list => [...list].sort((a, b) => a - b)[list.length >> 1] ?? 0;
  const out = traced.ids.map((_, index) => Math.max(...channels.map(c => Math.max(0, traced.low[3 * index + c] - pixels[3 * index + c], pixels[3 * index + c] - traced.high[3 * index + c]))));
  const apart = traced.ids.flatMap((id, index) => (id || everywhere) && !traced.edges.has(index) ? [Math.max(...channels.map(c => Math.abs(traced.colour[3 * index + c] - pixels[3 * index + c])))] : []);
  const inside = [...out.keys()].filter(index => !traced.edges.has(index)), at = [...traced.edges], worst = list => Math.max(0, ...list.map(index => out[index]));
  return {out, beyond: inside.filter(index => out[index] > strict), stray: at.filter(index => out[index] > edge),
    pixels: inside.length, exact: inside.filter(index => !traced.loose.has(index)).length, worst: worst(inside), middle: middle(apart), edges: at.length, worstEdge: worst(at)};
}

/** What a frame measures, drawn that `way`. Throws where it is out of its limits, `three` being the version of Three that draws. */
export function hold(three, traced, scene, pixels, way, {width, name = traced.name}) {
  const limits = limitsOf(three, traced.name, way), {beyond, stray, out: _, ...told} = judge(traced, pixels, limits, skied(scene)), row = {frame: name, ...told, beyond: beyond.length, stray: stray.length};
  ok(row.beyond === 0 && row.stray <= (limits.stray && Math.max(2, limits.stray * row.edges)) && row.middle <= limits.middle, `${JSON.stringify(row)}; the first: ${[...beyond, ...stray].slice(0, 4).map(at => `${at % width},${at / width | 0}`).join(' ')}`);
  return row;
}
/** The pictures of a scene one after the other, each at its moment: those of before, where one of its nodes was somewhere else, and its own. */
export const steps = ({scene, time = 0, before}) => [...[before ?? []].flat().map(({time: then = time, ...was}) => ({time: then, scene: {...scene, nodes: scene.nodes.map(node => node.id === was.id ? {...node, ...was} : node)}})), {time, scene}];

/**
 * `scenes` and `tracer` are the two files of `crates/optics/tests/fixtures`, `changed` what `scenes.mjs` says of a scene that
 * a host changes, and `inlined` a document that shows assets and the same with their points in it (`assets.mjs`). `only` asks for the frames whose names start so, and `samples` for how many places of a pixel are looked at; `ways` for some of the ways: `screen`, that of the materials
 * of Three, `traced` and `view`. `gpu` refuses a software rasteriser. Throws at the first frame beyond its limits; returns what
 * each measured.
 */
export async function samePictureWitness(ask, {scenes, tracer, changed, inlined}, {only, ways = ['screen', 'traced', 'view'], gpu = false} = {}) {
  // What goes wrong in a page is told by the scene that was drawn.
  let drawing = 'before any scene';
  const call = async (...asked) => { try { return await ask(...asked); } catch (error) { throw new Error(`${drawing}: ${error.message}`, {cause: error}); } };
  const three = await call('three'), {width, height, unit} = scenes, report = {three, frames: []};
  if (scenes.assets) await call('assets', scenes.assets);
  const drawn = [];
  const held = (traced, scene, pixels, way, name = traced.name) => report.frames.push(hold(three, traced, scene, pixels, way, {width, name}));
  for (const [index, frame] of scenes.frames.entries()) {
    const {name, again, light, samples, time = 0, before, rays = 1, scene} = frame;
    if (only && !only.some(asked => name.startsWith(asked))) continue;
    drawing = name;
    const traced = unpack(tracer.frames[index], unit), way = light === 'traced' ? 'traced' : 'screen';
    ok(traced.name === name, name + ' is drawn by both');
    const mount = async (way, more = {}) => {
      let shot = await call('mount', {...scene, ...more}, width, height, {light: way === 'traced' ? way : light, samples}, time);
      const {renderer, lost} = shot;
      ok(!lost, name + ' has its context');
      report.renderer = renderer;
      if (gpu) ok(!/swiftshader|llvmpipe|software|basic render/i.test(renderer), 'a graphics processor was asked for: ' + renderer);
      if (before) {
        // It was somewhere else, and comes back.
        const places = [before].flat(), {position} = scene.nodes.find(node => node.id === places[0].id);
        for (const {id, time: then = time, ...was} of places) { await call('change', {nodes: {[id]: was}}); await call('capture', then); }
        await call('change', {nodes: {[places[0].id]: {position}}}); shot = await call('capture', time);
      }
      return shot.pixels;
    };
    if (ways.includes('view')) {
      let pixels;
      for (const [k, {scene, time}] of steps(frame).entries()) ({pixels} = await call('trace', scene, width, height, rays, time, k === 0));
      held(traced, scene, pixels, 'view', name + ', by the view'); if (rays > 1 || !ways.includes(way) && !ways.includes('traced')) drawn.push({traced, pixels});
    }
    if (rays > 1) continue;
    if (way !== 'traced' && ways.includes('traced')) {
      const pixels = await mount('traced');
      held(traced, scene, pixels, 'traced', name + ', traced');
      if (!ways.includes(way)) drawn.push({traced, pixels});
      if (again) held(traced, scene, await mount('traced', {post: NOTHING}), 'traced', name + ', traced and finished');
    }
    if (!ways.includes(way)) continue;
    const pixels = await mount(way);
    drawn.push({traced, pixels}); held(traced, scene, pixels, way);
    if (LOST.includes(name)) {
      await call('loseAndRestore');
      ok((await call('capture')).pixels.every((value, at) => value === pixels[at]), name + ' is the same once its context is lost and given back');
      report.restored = (report.restored ?? 0) + 1;
    }
    if (changed?.of === name) {
      // What a host moves, paints, hides or lights otherwise is so for a ray too: the picture is that of the document that says it.
      await call('change', changed.edits);
      const now = (await call('capture')).pixels, {pixels: said} = await call('mount', changed.scene, width, height, {light}), off = list => list.filter((value, at) => Math.abs(value - said[at]) > 1).length;
      report.changed = {off: off(now), before: off(pixels)};
      ok(report.changed.off === 0 && report.changed.before > .2 * said.length, `${name}, changed: ${JSON.stringify(report.changed)}`);
    }
    // Three's own dome in the place of ours: the clouds of the two are the same since its version 187.
    if (three >= 187 && THEIRS.includes(name)) {
      // Theirs is painted on a box, whose corners a rasteriser moves by a sixteenth of a pixel or less: at the edge of a cloud, some bytes.
      const theirs = (await call('borrowSky', scene.environment.sky)).pixels, apart = theirs.map((value, at) => Math.abs(value - pixels[at])), far = apart.filter(value => value > 1).length / apart.length;
      report.theirs = {worst: Math.max(report.theirs?.worst ?? 0, ...apart), beyondOne: Math.max(report.theirs?.beyondOne ?? 0, far)};
      ok(far <= .02 && report.theirs.worst <= 16, `${name} is the sky of Three: ${JSON.stringify(report.theirs)}`);
    }
    if (again) held(traced, scene, await mount(way, {post: NOTHING}), way, name + ', finished');
  }
  if (inlined && (!only || only.some(asked => 'asset-inlined'.startsWith(asked)))) {
    // A body by reference is drawn as the one whose points are in the document, by every way that a page has: to the byte, or
    // to two where a graphics processor does not draw one picture twice.
    report.inlined = {};
    for (const light of ['screen', 'followed', 'traced']) {
      drawing = 'asset-inlined, ' + light;
      const [shown, said] = [(await call('mount', inlined[0], width, height, {light})).pixels, (await call('mount', inlined[1], width, height, {light})).pixels], apart = shown.map((value, at) => Math.abs(value - said[at]));
      report.inlined[light] = {bytes: apart.filter(value => value > 0).length, most: Math.max(...apart)};
      ok(report.inlined[light].most <= 2, `${drawing}: ${JSON.stringify(report.inlined[light])}`);
    }
  }
  // The measure tells one picture from another, and one that is a pixel aside.
  for (const [k, {traced, pixels}] of drawn.entries()) {
    const other = pixels => judge(traced, pixels).beyond.length > ASIDE * width * height;
    ok(other(moved(pixels, width)), traced.name + ', a column and a row aside, is another picture');
    if (drawn.length > 1) ok(other(drawn[(k + 1) % drawn.length].pixels), traced.name + ' is not the next one');
  }
  if (ways.includes('screen') && (!only || only.some(asked => 'samples'.startsWith(asked)))) {
    // A sheet that glows before nothing: one place of a pixel is on it or not, and four of them may be both.
    const sheet = {version: '2', camera: {position: [0, 0, 4], target: [0, 0, 0]}, lights: [{kind: 'ambient', intensity: 0}], materials: [{id: 'glow', baseColor: [0, 0, 0], roughness: 1, ior: 1, emissive: '#ffffff'}], nodes: [{id: 'sheet', material: 'glow', rotation: [0, 0, 20], primitive: {kind: 'quad', width: 2, height: 2}}]}, between = [];
    // On a canvas that was first asked for one, then on one that was first asked for the other.
    for (const [first, second] of [[1, 4], [4, 1]]) for (const light of ['screen', 'traced']) for (const samples of [first, second]) {
      const {pixels} = await call('mount', sheet, width, height, {fresh: samples === first, samples, light}), reds = pixels.filter((_, at) => at % 3 === 0), low = Math.min(...reds);
      between.push({samples, light, between: reds.filter(value => value !== low && value !== 255).length});
    }
    ok(between.every(({samples, between}) => samples === 1 ? between === 0 : between > 20), 'a scene is looked at in as many places of a pixel as it asks for: ' + JSON.stringify(between));
  }
  await call('dispose');
  const left = await call('live');
  ok(Object.values(left).every(value => value === 0), 'nothing is left alive: ' + JSON.stringify(left));
  return JSON.parse(JSON.stringify(report, (key, item) => typeof item === 'number' && !Number.isInteger(item) ? Number(item.toPrecision(3)) : item));
}

/**
 * What a frame of 1280 by 720 costs by each way of drawing it, in milliseconds, the middle one of `frames`: a room of plain
 * things, the same in metal, another in glass, a few things that a sky lights, a crowd of 1,200 solids with a sheet of 14,400
 * triangles, and a few things with a thousand sparks and puffs, a pool, two mists, a mark, a sign and a rim among them, or with
 * none: `measured` of `scenes.mjs`. `mount` is until the first picture, its shaders compiled.
 */
export async function samePictureCost(call, {scenes, measured}, {frames = 60, size = [1280, 720]} = {}) {
  const named = name => scenes.frames.find(frame => frame.name === name).scene, rows = [];
  let renderer = '';
  for (const [what, scene, ways] of [['a room', measured.plain, ['screen', 'traced']], ['softly shaded', measured.soft, ['screen', 'traced']], ['the same in metal', named('mirror-room'), ['screen', 'traced']], ['a room of glass', named('glass-row'), ['screen', 'followed', 'traced']], ['under a sky', named('lit-by-day'), ['screen', 'traced']], ['a crowd', measured.crowded, ['screen', 'traced']], ['a few things', measured.clear, ['screen', 'traced']], ['the same with effects', measured.smoky, ['screen', 'traced']]]) for (const light of ways) {
    // A moment at which all that is sent is there.
    const start = Date.now(), time = scene.effects?.length ? 2.6 : 0;
    ({renderer} = await call('mount', scene, ...size, {light}, time));
    const mount = Date.now() - start;
    rows.push({what, light, mount, ...await call('cost', {frames, time})});
  }
  await call('dispose');
  return {unit: 'ms', frames, size, renderer, rows: rows.map(row => JSON.parse(JSON.stringify(row, (key, value) => typeof value === 'number' && !Number.isInteger(value) ? Number(value.toPrecision(3)) : value)))};
}
