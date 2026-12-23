// The same document, the same picture: what a browser draws of the scenes of `scenes.mjs` held against what the Rust tracer
// drew of them, on every pixel. No pixel is set aside: where a small step to the side shows something else (the edge of a
// surface, of a texel, of a shadow) the tracer says how far that goes, and WebGL has to be within it.
//
// It draws nothing itself: `call(name, ...args)` asks a stage (`../render-contract/stage.mjs`).
//
// Bytes of sRGB. `strict` is the most that a pixel may be out by and pass, `edge` the same where two faces meet: a browser
// blends there what each of them is at the centre of the pixel, though it stops before, and one edge in a hundred may be of
// another face, where a rasteriser put a corner a sixteenth of a pixel away. `middle` is the median distance on the
// surfaces, all pixels counted.
const SINCE_186 = {strict: 2, edge: 24, stray: .01, middle: .5, on: {}};
// Before its version 186 Three diffused what a surface mirrors, and lost what the facets of a rough metal send one another:
// it did not draw the same picture, and what follows is declared, not wanted.
const BEFORE_186 = {strict: 8, edge: 24, stray: .01, middle: 4, on: {matters: {strict: 38}}};
export const limitsOf = (three, name) => { const {on, ...limits} = three < 186 ? BEFORE_186 : SINCE_186; return {...limits, ...on[name]}; };

/** The share of a picture that is another one a pixel aside, at least: less where half of that pixel is allowed. */
export const leastAside = slack => slack < .5 ? .05 : .01;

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
/** How far each pixel is out of its bounds, and what that makes of a frame. */
export function judge(traced, pixels, {strict, edge} = SINCE_186) {
  const channels = [0, 1, 2], middle = list => [...list].sort((a, b) => a - b)[list.length >> 1] ?? 0;
  const out = traced.ids.map((_, index) => Math.max(...channels.map(c => Math.max(0, traced.low[3 * index + c] - pixels[3 * index + c], pixels[3 * index + c] - traced.high[3 * index + c]))));
  const apart = traced.ids.flatMap((id, index) => id && !traced.edges.has(index) ? [Math.max(...channels.map(c => Math.abs(traced.colour[3 * index + c] - pixels[3 * index + c])))] : []);
  const inside = [...out.keys()].filter(index => !traced.edges.has(index)), at = [...traced.edges], worst = list => Math.max(0, ...list.map(index => out[index]));
  return {out, beyond: inside.filter(index => out[index] > strict), stray: at.filter(index => out[index] > edge),
    pixels: inside.length, exact: inside.filter(index => !traced.loose.has(index)).length, worst: worst(inside), middle: middle(apart), edges: at.length, worstEdge: worst(at)};
}

/**
 * `scenes` and `tracer` are the two files of `crates/optics/tests/fixtures`. `only` asks for the frames whose names start so.
 * `gpu` refuses a software rasteriser. Throws at the first frame beyond its limits; returns what each measured.
 */
export async function samePictureWitness(call, {scenes, tracer}, {only, gpu = false} = {}) {
  const three = await call('three'), {width, height, unit} = scenes, report = {three, frames: []};
  const drawn = [];
  for (const [index, {name, slack, scene}] of scenes.frames.entries()) {
    if (only && !only.some(asked => name.startsWith(asked))) continue;
    const traced = unpack(tracer.frames[index], unit), limits = limitsOf(three, name), {pixels, renderer, lost} = await call('mount', scene, width, height, {});
    ok(traced.name === name && !lost, name + ' is drawn by both');
    report.renderer = renderer;
    if (gpu) ok(!/swiftshader|llvmpipe|software|basic render/i.test(renderer), 'a graphics processor was asked for: ' + renderer);
    const {beyond, stray, out: _, ...told} = judge(traced, pixels, limits), row = {frame: name, ...told, beyond: beyond.length, stray: stray.length};
    drawn.push({traced, pixels, slack}); report.frames.push(row);
    ok(row.beyond === 0 && row.stray <= limits.stray * row.edges && row.middle <= limits.middle, `${JSON.stringify(row)}; the first: ${[...beyond, ...stray].slice(0, 4).map(at => `${at % width},${at / width | 0}`).join(' ')}`);
  }
  // The measure tells one picture from another, and one that is a pixel aside.
  for (const [k, {traced, pixels, slack}] of drawn.entries()) {
    const aside = pixels.map((_, at) => pixels[at + 3] ?? 0), seen = traced.ids.filter(id => id).length;
    ok(judge(traced, aside).beyond.length > seen * leastAside(slack), traced.name + ', a pixel aside, is another picture');
    if (drawn.length > 1) ok(judge(traced, drawn[(k + 1) % drawn.length].pixels).beyond.length > seen / 20, traced.name + ' is not the next one');
  }
  await call('dispose');
  const left = await call('live');
  ok(Object.values(left).every(value => value === 0), 'nothing is left alive: ' + JSON.stringify(left));
  return JSON.parse(JSON.stringify(report, (key, item) => typeof item === 'number' && !Number.isInteger(item) ? Number(item.toPrecision(3)) : item));
}
