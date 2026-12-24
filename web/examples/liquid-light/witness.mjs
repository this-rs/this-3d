// What a browser draws of a liquid, held against the Rust tracer and against the laws of light: the colour of a film through
// its own thickness, of a wavy one over a striped bed, of a rough one facet by facet; where the light of a lamp is gathered;
// three thick bodies of glass; then a lost context, something that moves, and what is left alive after dispose.
//
// It draws nothing itself: `call(name, ...args)` asks a stage (`../render-contract/stage.mjs`), in this page or in a browser at
// the other end of a driver. No speed is measured or claimed.
import {weighed, whole} from './scenes.mjs';

/** sRGB bytes of a linear colour, not rounded. */
const bytes = value => { const v = Math.min(Math.max(value, 0), 1); return 255 * (v <= .0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - .055); };
const linear = byte => { const v = byte / 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; };
const unpack = (text, digits, unit = 1) => Array.from({length: text.length / digits}, (_, k) => parseInt(text.slice(k * digits, (k + 1) * digits), 16) * unit);
function ok(condition, message) { if (!condition) throw new Error(message); }
const tidy = value => JSON.parse(JSON.stringify(value, (key, item) => typeof item === 'number' && !Number.isInteger(item) ? Number(item.toPrecision(3)) : item));
const middle = values => [...values].sort((a, b) => a - b)[values.length >> 1] ?? 0;

/**
 * How far a picture is from the tracer's, in sRGB bytes, on the pixels of one surface that have only it around them. An edge
 * that the liquid bends falls elsewhere in a pixel for each of the two: what the tracer's picture changes by around a pixel is
 * what it may be off by there. `beyond` counts the pixels that are further off than `flat` and that share, `slope`, of it.
 */
export function compare(image, pixels, width, height, id, {flat = 2, slope = 1} = {}) {
  const off = [], row = {pixels: 0, beyond: 0, worst: 0};
  for (let y = 1; y < height - 1; y++) for (let x = 1; x < width - 1; x++) {
    const at = y * width + x, around = [-width - 1, -width, -width + 1, -1, 0, 1, width - 1, width, width + 1].map(step => at + step);
    if (around.some(k => image.ids[k] !== id)) continue;
    let far = false;
    for (let c = 0; c < 3; c++) {
      const near = around.map(k => bytes(image.colour[3 * k + c])), distance = Math.abs(pixels[3 * at + c] - bytes(image.colour[3 * at + c]));
      off.push(distance);
      row.worst = Math.max(row.worst, distance);
      if (distance > flat + slope * (Math.max(...near) - Math.min(...near))) far = true;
    }
    row.pixels++; if (far) row.beyond++;
  }
  return {...row, middle: middle(off), mean: off.reduce((sum, value) => sum + value, 0) / Math.max(1, off.length)};
}

/**
 * `films` and `filmTracer` are the flat film seen at three incidences and the tracer's image of it; `scenes` and `tracer` the
 * frames of `scenes.mjs`. `only` asks for some parts: film, through, rough, gathered, bodies, life. `light` is how a page follows
 * the light: `followed`, through pictures of the scene, or `traced`, through the scene itself, as the tracer does: then a body
 * is the tracer's to a byte, whatever stands behind it. Throws at the first measure beyond its threshold; returns every measure.
 */
export async function liquidLightWitness(call, {films, filmTracer, scenes, tracer}, {only, light = 'followed'} = {}) {
  const wants = part => !only || only.includes(part), report = {three: await call('three'), light}, exact = light === 'traced';
  const idle = await call('live'), followed = {light};
  const traced = Object.fromEntries(tracer.frames.map(({name, ids, colour}) => [name, {ids: unpack(ids, 2), colour: unpack(colour, 4, tracer.colourUnit)}]));
  const frames = whole(scenes), number = (frame, id) => 1 + frame.scene.nodes.map(node => node.id).sort().indexOf(id);
  const show = async (scene, {width, height}, options = followed) => {
    const shot = await call('mount', scene, width, height, options);
    ok(shot.lost === false, 'the context is there');
    report.renderer = shot.renderer;
    return shot.pixels;
  };

  if (wants('film')) {
    // 1. A flat film, 1 and 2 mm deep, at 0°, 50° and 75°: every pixel of it.
    const {width, height, colourUnit} = filmTracer;
    report.film = [];
    for (const [k, frame] of films.frames.entries()) {
      const image = {ids: filmTracer.frames[k].ids, colour: filmTracer.frames[k].colour.map(value => value * colourUnit)};
      const row = compare(image, await show(frame.scene, {width, height}), width, height, 3, {slope: .25});
      const plain = compare(image, await show(frame.scene, {width, height}, {}), width, height, 3, {slope: .25});
      ok(row.pixels > 1200 && row.beyond === 0 && row.worst < (exact ? 1 : 4), `${frame.name}: ${JSON.stringify(row)}`);
      // Three's own way, one thickness for the whole film and nothing in its face, is what this measure tells apart.
      ok(plain.beyond > .9 * plain.pixels && plain.middle > 8, `${frame.name}, one thickness: ${JSON.stringify(plain)}`);
      report.film.push({frame: frame.name, ...row, oneThickness: {worst: plain.worst, middle: plain.middle}});
    }
  }
  for (const frame of frames) {
    const {name, kind, width, height, scene} = frame, image = traced[name], own = frame.film || frame.bodies ? number(frame, frame.film ?? frame.bodies[0]) : null;
    if (!wants(kind)) continue;
    report[kind] ??= [];
    if (kind === 'through') {
      // 2. Ripples over stripes: bent, faded by its own depth, and with the panel in its face.
      const row = compare(image, await show(scene, frame), width, height, own), plain = compare(image, await show(scene, frame, {}), width, height, own);
      ok(row.pixels > 4000 && row.middle < .6 && row.beyond <= (exact ? 0 : .01 * row.pixels), `${name}: ${JSON.stringify(row)}`);
      ok(plain.beyond > .5 * plain.pixels, `${name}, one thickness: ${JSON.stringify(plain)}`);
      report[kind].push({frame: name, ...row, oneThickness: {beyond: plain.beyond, middle: plain.middle}});
    }
    if (kind === 'rough') {
      // 3. The same facets in the same pixels: the grain itself is the tracer's.
      const pixels = await show(scene, frame), row = compare(image, pixels, width, height, own), smooth = structuredClone(scene);
      smooth.materials.find(({id}) => id === 'liquid').roughness = 0;
      const clean = compare(image, await show(smooth, frame), width, height, own);
      ok(row.pixels > 1200 && row.middle < (exact ? .5 : 1) && row.mean < (exact ? .5 : 1.5) && row.beyond <= (exact ? 0 : .02 * row.pixels), `${name}: ${JSON.stringify(row)}`);
      ok(clean.mean > (name.startsWith('finer') ? 1.3 : 2) * row.mean, `${name}, smooth: ${JSON.stringify(clean)} for ${JSON.stringify(row)}`);
      if (frame.columns) {
        // And down a column, what the sum over the facets says. What is seen through a face is read in a picture of the scene,
        // half way between its pixels: by as much as the edge changes in half of one it may be off.
        let most = 0;
        frame.columns.forEach((told, x) => told.forEach((value, c) => {
          const next = [x - 1, x + 1].map(k => Math.abs((frame.columns[k] ?? told)[c] - value));
          let sum = 0; for (let y = 0; y < height; y++) sum += linear(pixels[3 * (y * width + x) + c]) / height;
          most = Math.max(most, Math.abs(sum - value) - .5 * Math.max(...next));
        }));
        ok(most < .02, `${name}: ${most} from the sum over the facets`);
        row.fromLaw = most;
      }
      report[kind].push({frame: name, ...row, smooth: clean.mean});
    }
    if (kind === 'gathered') {
      // 4. The floor under a wavy film: each pixel against the map of the rays, where it is not brighter than a page can show.
      const pixels = await show(scene, frame), off = [];
      let dark = 0;
      const black = structuredClone(scene); delete black.lights[0].shadow.caustics;
      const shade = await show(black, frame);
      frame.columns.forEach((told, x) => {
        if (Math.max(...told) > .97) return;
        // An eye in the liquid sees the floor through what is left of it: a ray does, and a picture of the floor does not.
        for (let y = 0; y < height; y++) told.forEach((value, c) => {
          off.push(Math.abs(linear(pixels[3 * (y * width + x) + c]) / (exact ? value * frame.veil[c] : value) - 1));
          if (shade[3 * (y * width + x) + c] < 3) dark++;
        });
      });
      const row = {frame: name, places: off.length, middle: middle(off), worst: Math.max(...off)};
      ok(off.length > 600 && row.middle < .012 && row.worst < .035, `${name}: ${JSON.stringify(row)}`);
      // A clear body that casts was a black shadow, and still is for a lamp that is not told to gather. On a floor that the
      // liquid stands on, Three shifts the shadow of so thin a film off it: there, what is missing is the dimming. A ray to the
      // lamp goes through it, and brings its tint.
      ok(name === 'gathered-under' || exact ? dark === 0 : dark > .95 * off.length, `${name}: the shadow without it, ${dark} of ${off.length}`);
      report[kind].push(row);
    }
    if (kind === 'bodies') {
      // 5. Thick bodies. What stands behind them is only known as far as the eye sees it: most of each is the tracer's, not all.
      // Before its version 186 Three diffused from a lit surface what it also mirrored: the floor is that much brighter.
      const pixels = await show(scene, frame), plain = await show(scene, frame, {}), brighter = report.three < 186 ? 4 : 0, flat = 2 + brighter;
      for (const id of ['a-floor', ...frame.bodies]) {
        const row = compare(image, pixels, width, height, number(frame, id), {flat}), before = compare(image, plain, width, height, number(frame, id), {flat});
        const most = id === 'a-floor' ? .001 : exact ? 0 : .3;
        ok(row.pixels > 150 && row.middle < (exact ? .5 : 1.5 + brighter) && row.beyond <= most * row.pixels, `${name}, ${id}: ${JSON.stringify(row)}`);
        // Three's own way is another picture, and this tells it: on a tenth of the body at least.
        if (id !== 'a-floor') ok(before.beyond > Math.max(.1 * before.pixels, 1.5 * row.beyond), `${name}, ${id}, one thickness: ${JSON.stringify(before)}`);
        report[kind].push({surface: id, ...row, oneThickness: {beyond: before.beyond, middle: before.middle}});
      }
    }
    if (kind === 'fallen') {
      // 6. All the light that three bodies gather, beside them on the floor: none is lost at their edges, however few the beams are.
      const pixels = await show(scene, frame);
      // On floors one above the other, and beyond the picture that is taken around the bodies, each of them has its own.
      for (const id of frame.floors) {
        const own = number(frame, id), light = [0, 0]; image.ids.forEach((seen, k) => { if (seen === own) for (let c = 0; c < 3; c++) { light[0] += linear(pixels[3 * k + c]); light[1] += Math.min(1, image.colour[3 * k + c]); } });
        const row = {frame: name, surface: id, ...compare(image, pixels, width, height, own), light: light[0] / light[1] - 1};
        ok(row.pixels > 13000 / frame.floors.length ** 2 && row.beyond <= .003 * row.pixels && Math.abs(row.light) < .004, `${name}: ${JSON.stringify(row)}`);
        report[kind].push(row);
      }
    }
  }
  if (wants('fallen') && !exact) {
    // And weighed, in the pictures themselves, against rays that are followed one by one through the ball.
    for (const {name, scene, places, most} of weighed()) {
      const sums = await call('fallen', scene, places.map(([, corners]) => corners), {size: 1024});
      for (const [k, [place, , told]] of places.entries()) {
        const row = {frame: name, surface: place, near: sums[k][0], beyond: sums[k][1], told, off: (sums[k][0] + sums[k][1]) / told - 1};
        ok(Math.abs(row.off) < most, `a ball over ${name}: ${JSON.stringify(row)}`);
        report.fallen.push(row);
      }
    }
  }
  if (wants('life')) {
    // 7. Lost and found: the pictures it looks at are taken again.
    const frame = frames.find(({name}) => name === 'glass'), before = await show(frame.scene, frame), off = (a, b, by = 2) => a.filter((value, k) => Math.abs(value - b[k]) > by).length;
    // Firefox on a Mac draws a view twice, and here and there a byte or two is not the same: what is lost and found is as close to
    // it as another picture of it is, and the very same wherever that one is.
    let steady = true;
    for (let turn = 0; turn < 3; turn++) steady &&= off((await call('capture')).pixels, before, 0) === 0;
    const loss = await call('loseAndRestore');
    ok(loss.during && !loss.after, 'the context is lost, then there again');
    const found = (await call('capture')).pixels, others = off(found, before, 0);
    ok(found.length === before.length && off(found, before) === 0 && others < (steady ? 1 : before.length / 1000), `the picture after the restored context is the one before the loss: ${others} bytes are not`);
    // Moved, a body takes its light with it: the picture is that of a scene that has it there. Back, it is as it was.
    await call('move', 'b-ball', .25);
    const moved = (await call('capture')).pixels, there = structuredClone(frame.scene);
    let changed = 0; for (let k = 0; k < moved.length; k++) if (Math.abs(moved[k] - before[k]) > 8) changed++;
    await call('move', 'b-ball', -.25);
    // There and back is not to the last bit of a double: here and there a graphics processor rounds another way.
    const again = off((await call('capture')).pixels, before);
    ok(changed > 1000 && again < before.length / 1000, `moved and put back: ${changed}, then ${again}`);
    there.nodes.find(({id}) => id === 'b-ball').position[0] += .25;
    ok(off(await show(there, frame), moved) < moved.length / 1000, 'a body that moved is drawn, with its light, as one that was there from the start');
    // Nothing is left alive, mount after mount.
    const left = [];
    for (let turn = 0; turn < 4; turn++) { await show(frames[turn % 2 ? 1 : 6].scene, frames[turn % 2 ? 1 : 6]); await call('dispose'); left.push(await call('live')); }
    for (const count of left) ok(Object.values(count).every(value => value === 0), 'nothing is left alive: ' + JSON.stringify(count));
    report.life = {steady, changed, idle: Object.values(idle).every(value => value === 0)};
  }
  await call('dispose');
  return tidy(report);
}

/**
 * What a frame costs, by the way its clear bodies are drawn: ripples that fill a picture of 1080 × 720, smooth and rough, and
 * three bodies of glass in one of 1440 × 720, whose light on the floor is followed once, or again in each frame as one of them
 * moves. Milliseconds, the middle one of `frames`. Without a graphics processor, `small` is by how much each side is shorter.
 */
export async function liquidLightCost(call, scenes, {frames = 60, small = 1} = {}) {
  const [ripples, glass] = ['ripples', 'glass'].map(name => whole(scenes).find(frame => frame.name === name).scene), rows = [];
  const without = scene => { const plain = structuredClone(scene); for (const light of plain.lights) delete light.shadow?.caustics; return plain; };
  const rough = structuredClone(ripples); rough.materials.find(({id}) => id === 'liquid').roughness = .5;
  for (const [what, scene, size, options, more] of [
    ['ripples, one thickness', ripples, [1080, 720], {}], ['ripples, followed', ripples, [1080, 720], {light: 'followed'}], ['ripples, traced', ripples, [1080, 720], {light: 'traced'}],
    ['rough ripples, followed, 16 facets', rough, [1080, 720], {light: 'followed'}],
    // A picture of that size takes seconds: a browser gives up on one that takes too many.
    ['rough ripples, traced, 16 facets, a sixteenth of the pixels', rough, [270, 180], {light: 'traced'}],
    ['glass, one thickness', without(glass), [1440, 720], {}], ['glass, followed', without(glass), [1440, 720], {light: 'followed'}], ['glass, traced', without(glass), [1440, 720], {light: 'traced'}],
    ['glass, followed, its light gathered', glass, [1440, 720], {light: 'followed'}], ['the same, a body moves', glass, [1440, 720], {light: 'followed'}, {moving: 'b-ball'}],
    ['glass, traced, its light gathered', glass, [1440, 720], {light: 'traced'}], ['traced, a body moves', glass, [1440, 720], {light: 'traced'}, {moving: 'b-ball'}]].map(([what, scene, size, ...rest]) => [what, scene, size.map(side => Math.round(side * small)), ...rest])) {
    const {renderer} = await call('mount', scene, ...size, options);
    rows.push({what, size, ...await call('cost', {frames, ...more}), renderer});
  }
  await call('dispose');
  return {unit: 'ms', frames, renderer: rows[0].renderer, rows: tidy(rows.map(({renderer, ...row}) => row))};
}
