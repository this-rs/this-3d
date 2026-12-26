// A hundred figures of 50,000 triangles that hang on nineteen bones, each of them walking at a moment of its own, in every engine. This one chooses
// by itself what it draws of each; the others are given whole meshes of it from fine to coarse, and for each frame which of them stands for
// each figure: the coarsest that is no more than a pixel off. Where the bones are comes from one table for all: none has to work it out.
import {aside, gauge, sorted} from './support.js';

const next = () => new Promise(requestAnimationFrame), unit = a => a.map(x => x / Math.hypot(...a));
export const lights = {sun: unit([0.5, 0.62, 0.6]), sunlight: [2.6, 2.4, 2.1], above: [0.5, 0.6, 0.8], below: [0.25, 0.22, 0.18]};
export const FOV = 50, NEAR = 0.05, FAR = 200;
/** The shadow of the sun as the other engines have it: four maps of so many texels on a side, over so many metres ahead of the eye. */
export const CASCADES = 4, TEXELS = 2048, SHADOWS = 40;
/** What a figure and the floor are made of. */
export const FIGURE = {color: [0.5, 0.42, 0.36], roughness: 0.8}, FLOOR = {color: [0.35, 0.36, 0.33], roughness: 0.95, wide: 120};
const APART = 1.7, MOMENTS = 64;

/** Where each bone of a GLB carries what is at rest, at so many moments of its clip: a matrix each, column after column. */
function posed(glb) {
  const words = new DataView(glb), long = words.getUint32(12, true), {accessors, bufferViews, nodes, skins: [skin], animations: [clip], scenes} = JSON.parse(new TextDecoder().decode(new Uint8Array(glb, 20, long)));
  const numbers = k => { const {bufferView, count, type} = accessors[k]; return new Float32Array(glb, 28 + long + bufferViews[bufferView].byteOffset, count * {SCALAR: 1, VEC3: 3, VEC4: 4, MAT4: 16}[type]); };
  const times = (a, b) => Float64Array.from({length: 16}, (_, i) => [0, 1, 2, 3].reduce((sum, k) => sum + a[4 * k + i % 4] * b[4 * (i >> 2) + k], 0));
  const put = ([x, y, z], [a, b, c, w]) => [1 - 2 * (b * b + c * c), 2 * (a * b + c * w), 2 * (a * c - b * w), 0, 2 * (a * b - c * w), 1 - 2 * (a * a + c * c), 2 * (b * c + a * w), 0, 2 * (a * c + b * w), 2 * (b * c - a * w), 1 - 2 * (a * a + b * b), 0, x, y, z, 1];
  const channels = clip.channels.map(({sampler, target: {node, path}}) => ({node, path, times: numbers(clip.samplers[sampler].input), values: numbers(clip.samplers[sampler].output)}));
  const binds = numbers(skin.inverseBindMatrices), out = new Float32Array(MOMENTS * skin.joints.length * 16), duration = channels[0].times.at(-1);
  for (let moment = 0; moment < MOMENTS; moment++) {
    const at = duration * moment / MOMENTS, moved = nodes.map(({translation = [0, 0, 0], rotation = [0, 0, 0, 1]}) => ({translation, rotation}));
    for (const {node, path, times: own, values} of channels) {
      const k = Math.max(own.findIndex(t => t > at) - 1, 0), t = (at - own[k]) / (own[k + 1] - own[k]), many = path === 'rotation' ? 4 : 3;
      const [a, b] = [k, k + 1].map(i => [...values.subarray(many * i, many * (i + 1))]), sign = many === 4 && a.reduce((sum, x, i) => sum + x * b[i], 0) < 0 ? -1 : 1, mean = a.map((x, i) => x * (1 - t) + sign * b[i] * t);
      moved[node][path] = many === 4 ? unit(mean) : mean;
    }
    const worlds = [], go = (k, base) => { const own = times(base, put(moved[k].translation, moved[k].rotation)); worlds[k] = own; for (const child of nodes[k].children ?? []) go(child, own); };
    for (const root of scenes[0].nodes) go(root, put([0, 0, 0], [0, 0, 0, 1]));
    skin.joints.forEach((node, b) => out.set(times(worlds[node], binds.subarray(16 * b, 16 * b + 16)), 16 * (moment * skin.joints.length + b)));
  }
  return {matrices: out, bones: skin.joints.length, duration};
}

export async function load(folder, many) {
  const get = async name => (await fetch(folder + name)).arrayBuffer(), surfaces = JSON.parse(new TextDecoder().decode(await get('levels.json')));
  const surface = surfaces.find(({bones}) => bones > 0), [data, glb] = await Promise.all([get(surface.file), get('figure.glb')]), {matrices, bones, duration} = posed(glb);
  // Twenty-four bytes a vertex: three numbers of 32 bits for its place, three of 8 for its normal and one of nothing, four bones and how much each carries.
  for (const level of surface.levels) Object.assign(level, {vertexBytes: new Uint8Array(data, level.at, 24 * level.vertices), indices: new Uint32Array(data, level.at + 24 * level.vertices, 3 * level.triangles)});
  // The same as rows, three for each.
  const rows = Float32Array.from({length: matrices.length / 16 * 12}, (_, i) => { const b = Math.floor(i / 12), r = i % 12 >> 2, c = i % 4; return matrices[16 * b + 4 * c + r]; });
  let seed = 5;
  const chance = (a, b) => { seed = seed * 48271 % 2147483647; return a + (b - a) * seed / 2147483647; }, across = Math.ceil(Math.sqrt(many));
  const figures = Array.from({length: many}, (_, k) => {
    const [x, z] = [k % across, Math.floor(k / across)].map(i => (i - (across - 1) / 2) * APART + chance(-0.35, 0.35)), turn = chance(0, 6.283), [c, s] = [Math.cos(turn), Math.sin(turn)];
    return {at: [x, 0, z], turn, begins: chance(0, 1), matrix: [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, x, 0, z, 1], rows: [c, 0, s, x, 0, 1, 0, 0, -s, 0, c, z]};
  });
  /** Which moment of the table a figure is at, some seconds after all began. */
  const moment = (k, seconds) => Math.floor((seconds / duration + figures[k].begins) % 1 * MOMENTS);
  return {...surface, folder, bones, figures, half: across * APART / 2,
    matricesOf: (k, seconds) => { const at = 16 * bones * moment(k, seconds); return matrices.subarray(at, at + 16 * bones); },
    rowsOf: (k, seconds) => { const at = 12 * bones * moment(k, seconds); return rows.subarray(at, at + 12 * bones); }};
}

/** Which level stands for each figure, seen from there: the coarsest that is no more than a pixel off at the place of it that is nearest to the eye. */
export function levelsFor({figures, center, radius, levels}, eye, height) {
  const focal = height / 2 / Math.tan(FOV * Math.PI / 360);
  return figures.map(({at}) => {
    const far = Math.max(NEAR, Math.hypot(at[0] - eye[0], center[1] - eye[1], at[2] - eye[2]) - radius);
    let k = 0;
    while (k + 1 < levels.length && levels[k + 1].far * focal <= far) k++;
    return k;
  });
}

/**
 * On the screen for some seconds, with how much of it is on the thread that draws; then as fast as they go, with two on the way, with all figures and
 * with none: what they cost is what is between.
 */
export async function measureCrowd({engine, webgpu, folder, width, height, many = 100, seconds = 8, through = 240, rounds = 3, shown = true, shadow = true, look: from = null, parts = false, tune = {}}) {
  const canvas = Object.assign(document.createElement('canvas'), {width, height});
  document.body.replaceChildren(canvas);
  const pixels = webgpu && !shown ? aside(canvas) : null, crowd = await load(folder, many);
  const modules = {'this-3d': () => import('./crowd-this-3d.js'), three: () => import('./crowd-three.js'), babylon: () => import('./crowd-babylon.js'), playcanvas: () => import('./crowd-playcanvas.js')};
  const own = await (await modules[engine]()).open(canvas, crowd, {webgpu, shadow, ...tune});
  // Around them, at the height of an eye, three metres from the nearest.
  const look = share => { const a = 0.8 + 1.1 * share, far = crowd.half + 3; return {eye: [far * Math.cos(a), 1.7, far * Math.sin(a)], at: [0.2 * far * Math.cos(a), 0.9, 0.2 * far * Math.sin(a)]}; };
  const draw = (share, time, count = many) => { const view = look(share); own.draw(view, time, count, levelsFor(crowd, view.eye, height)); };
  const began = performance.now();
  do { draw(0, 0); await own.done(); await next(); } while (!await own.ready?.() && performance.now() - began < 60_000);
  for (let k = 0; k < (shown ? 40 : 3); k++) { draw(0, k / 60); await own.done(); await next(); }
  if (from !== null) {
    for (let k = shown ? 39 : 2; k >= 0; k--) { draw(from, 1 - k / 60); await own.done(); if (shown) await next(); }
    if (pixels) await fetch(`/look/${engine}-webgpu`, {method: 'POST', body: await pixels()});
    return {name: own.name, triangles: await own.triangles?.(), told: await own.told?.()};
  }
  const gaps = [], main = [];
  let last = await next();
  for (let share = 0, begun = last; share < 1;) {
    const from = performance.now();
    draw(share, (last - begun) / 1000);
    main.push(performance.now() - from);
    const now = await next();
    gaps.push(now - last);
    last = now;
    share = (now - begun) / 1000 / seconds;
  }
  const times = {all: [], none: []}, triangles = await own.triangles?.();
  const took = async (count, frames) => {
    const way = [], started = performance.now();
    for (let k = 0; k < frames; k++) {
      draw(k / frames, k / 60, count);
      way.push(own.done());
      if (way.length > 2) await way.shift();
    }
    await Promise.all(way);
    return (performance.now() - started) / frames;
  };
  // What each pass takes, where the graphics processor does not tell: how much longer a frame is with it than without it and all that come after.
  if (parts) {
    const told = {name: own.name, many, triangles, passes: own.passes};
    for (const [name, count] of [['all', many], ['none', 0]]) {
      const least = Array(own.passes.length + 1).fill(Infinity);
      for (let round = 0; round < rounds; round++) for (let until = 0; until <= own.passes.length; until++) {
        own.only(until);
        least[until] = Math.min(least[until], await took(count, Math.max(through >> 2, 1)));
      }
      own.only(Infinity);
      told[name] = least.slice(1).map((all, k) => Number((all - least[k]).toFixed(2)));
      told[name + 'All'] = Number(least.at(-1).toFixed(2));
    }
    return told;
  }
  const paces = [], pace = async () => { if (shown) paces.push(await gauge()); };
  await pace();
  for (let round = 0; round < rounds; round++) for (const [name, count] of [['all', many], ['none', 0]]) times[name].push(await took(count, through));
  await pace();
  const middle = list => sorted(list)[list.length >> 1], short = x => Number(x.toFixed(2));
  return {name: own.name, shadow, many, pace: paces.length ? Math.max(...paces) : null, perSecond: Math.round(1000 * gaps.length / gaps.reduce((a, b) => a + b, 0)), main: short(middle(main)), main95: short(sorted(main)[Math.floor(0.95 * main.length)]),
    all: short(middle(times.all)), none: short(middle(times.none)), more: short(middle(times.all) - middle(times.none)), triangles};
}
