// One document, two engines: small scenes in which everything that a document can say of a surface shows. Three draws them
// in a browser, the Rust tracer beside it, and `witness.mjs` holds one picture against the other, pixel for pixel.
//
// Where a pattern is finer than a pixel no two rasterisers agree, so the panels are drawn at one texel for each pixel, their
// centres on one another, and what is round wears patterns that are wide.
import {readFileSync} from 'node:fs';
import {shown} from './assets.mjs';
import {document as oneScene, posed} from '../one-scene/scene.mjs';
export const WIDTH = 48, HEIGHT = 36;
/** A sixteenth of a byte of sRGB. */
export const UNIT = 1 / 16;
const TEXELS = 128, PANEL = 12;

const even = intensity => ({kind: 'ambient', intensity}), sun = (direction, intensity = 1.8, color = [1, .95, .85], more = {}) => ({kind: 'directional', direction, intensity, color, ...more});
const lamp = (position, intensity = 6, color = [.8, .9, 1]) => ({kind: 'point', position, intensity, color});
const texture = (id, type, more = {}) => ({id, kind: 'procedural', procedural: {type, ...more}});
/** A flat rectangle of its own triangles, facing +Z: `uv` is what its corners wear, lower left then upper right. */
export function panel(id, material, [x, y, z], [width, height], uv, more = {}) {
  const [w, h] = [width / 2, height / 2], [a, b, c, d] = uv ?? [];
  return {id, material, position: [x, y, z], mesh: {positions: [-w, -h, 0, w, -h, 0, w, h, 0, -w, h, 0], indices: [0, 1, 2, 0, 2, 3], ...(uv ? {uvs: [a, b, c, b, c, d, a, d]} : {}), ...more}};
}
/**
 * A sheet of `n` by `m` cells that rises and falls, with the normals of what it stands for: both engines cut it into the
 * same triangles. What it wears stops short of the edge of a tile: on its own edge a browser reads a little beyond.
 */
export function sheet({n = 12, m = 8, width = 3.4, height = 2.2, rise = .28, uvs = true, colors} = {}) {
  const positions = [], normals = [], wraps = [], paint = [], indices = [], tidy = value => Math.round(value * 1e5) / 1e5;
  for (let j = 0; j <= m; j++) for (let i = 0; i <= n; i++) {
    const [s, t] = [i / n, j / m], [a, b] = [2 * Math.PI * s, Math.PI * t], dx = rise * 2 * Math.PI / width * Math.cos(a) * Math.sin(b), dy = rise * Math.PI / height * Math.sin(a) * Math.cos(b), long = Math.hypot(dx, dy, 1);
    positions.push((s - .5) * width, (t - .5) * height, rise * Math.sin(a) * Math.sin(b));
    normals.push(-dx / long, -dy / long, 1 / long); wraps.push(.05 + 1.4 * s, .04 + .92 * t);
    if (colors) paint.push(...colors(s, t));
    if (i < n && j < m) { const k = j * (n + 1) + i; indices.push(k, k + 1, k + n + 2, k, k + n + 2, k + n + 1); }
  }
  return {positions: positions.map(tidy), indices, normals: normals.map(tidy), ...(uvs ? {uvs: wraps.map(tidy)} : {}), ...(colors ? {colors: paint.map(tidy)} : {})};
}

/** Panels side by side, looked at from straight ahead: a metre is `PANEL` pixels, and a pixel is a texel. */
function board(name, lights, cells) {
  const textures = [], materials = [], nodes = [];
  for (const [k, {from = [0, 0], more = {}, ...material}] of cells.entries()) {
    const id = `p${String(k).padStart(2, '0')}`, place = [k % 4 - 1.5, 1 - (k / 4 | 0), 0], uv = [from[0], from[1], from[0] + PANEL, from[1] + PANEL].map(value => value / TEXELS), said = {roughness: 1};
    for (const [key, value] of Object.entries(material)) {
      if (!key.endsWith('Texture')) { said[key] = value; continue; }
      const {type, ...rest} = value, own = `${id}-${key.slice(0, -7).toLowerCase()}`;
      textures.push(texture(own, type, rest)); said[key] = own;
    }
    materials.push({id, ...said}); nodes.push(panel(id, id, place, [1, 1], uv, more));
  }
  return {name, scene: {version: '2', camera: {kind: 'orthographic', left: -2, right: 2, bottom: -HEIGHT / PANEL / 2, top: HEIGHT / PANEL / 2, near: .1, far: 20, position: [0, 0, 5], target: [0, 0, 0]}, lights, textures, materials, nodes}};
}

/** The ten patterns, and what cuts holes. */
function patterns() {
  const two = (colorA, colorB) => ({colorA, colorB});
  return board('patterns', [even(3)], [
    {baseColorTexture: {type: 'solid', color: '#c04a2a'}}, {from: [3, 5], baseColorTexture: {type: 'checker', scale: 32, ...two('#e8d070', '#20407a')}},
    {from: [58, 0], baseColorTexture: {type: 'gradient', ...two('#ff2010', '#1040ff')}}, {from: [17, 40], baseColorTexture: {type: 'noise', scale: 16, seed: 5, octaves: 3, ...two('#f0f0e0', '#102010')}},
    {from: [90, 11], baseColorTexture: {type: 'voronoi', scale: 16, seed: 9, jitter: .8, ...two('#fff2c0', '#802010')}}, {from: [121, 60], baseColorTexture: {type: 'bricks', scale: 24, mortar: .3, ...two('#b04020', '#d8d0c0')}},
    {from: [7, 9], baseColorTexture: {type: 'stripes', scale: 20, angle: 30, ...two('#20a060', '#f0f0f0')}}, {from: [33, 70], baseColorTexture: {type: 'dots', scale: 20, seed: 3, radius: .35, jitter: .9, ...two('#303050', '#ffcc30')}},
    {from: [0, 100], baseColorTexture: {type: 'wood', scale: 24, seed: 2, turbulence: 2.2, ...two('#d8a060', '#603010')}}, {from: [64, 64], baseColorTexture: {type: 'marble', scale: 32, seed: 7, turbulence: 2, ...two('#f8f8ff', '#404858')}},
    // Beyond the edge of the tile, where it starts again.
    {from: [-6, 122], baseColor: [.9, .8, .7], baseColorTexture: {type: 'checker', scale: 32, ...two('#ffffff', '#604020')}},
    {from: [10, 10], alphaMode: 'mask', alphaCutoff: .5, baseColorTexture: {type: 'dots', scale: 20, seed: 4, radius: .4, cutout: true, ...two('#60a0e0', '#000000')}}]);
}
/** What a texture says besides the colour: how rough, how metallic, how bright; and what each number multiplies. */
function matters() {
  const wall = {baseColor: [.6, .55, .5]};
  return board('matters', [even(.4), sun([.2, -.3, -1], 2.4), lamp([.4, .3, 1.6], 7)], [
    {...wall, roughness: .8, roughnessTexture: {type: 'stripes', scale: 16, angle: 45, colorA: '#ffffff', colorB: '#404040'}}, {...wall, metallic: 1, metallicTexture: {type: 'checker', scale: 32, colorA: '#ffffff', colorB: '#000000'}},
    {...wall, emissive: [.9, .5, .2], emissiveIntensity: .8, emissiveTexture: {type: 'gradient', colorA: '#ffffff', colorB: '#000000'}, from: [58, 0]}, {baseColor: [.9, .9, .6], baseColorTexture: {type: 'bricks', scale: 24, mortar: .3, colorA: '#b04020', colorB: '#d8d0c0'}, roughness: .7, roughnessTexture: {type: 'noise', scale: 16, colorA: '#ffffff', colorB: '#606060'}},
    // Green is read for one and blue for the other, whatever the rest of the colour is.
    {...wall, roughness: .9, roughnessTexture: {type: 'checker', scale: 32, colorA: '#00ff00', colorB: '#ff60ff'}}, {...wall, metallic: .8, metallicTexture: {type: 'checker', scale: 32, colorA: '#0000ff', colorB: '#ffff40'}},
    {...wall, normalScale: .6, normalTexture: {type: 'noise', scale: 16, octaves: 1}}, {...wall, roughness: .5, normalTexture: {type: 'voronoi', scale: 16, seed: 3}},
    {...wall, vertexColors: true, more: {colors: [1, .2, .1, .1, 1, .3, .2, .3, 1, 1, 1, .4]}}, {...wall, vertexColors: true, baseColorTexture: {type: 'checker', scale: 32, colorA: '#ffffff', colorB: '#606060'}, more: {colors: [1, .2, .1, .1, 1, .3, .2, .3, 1, 1, 1, .4]}},
    {...wall, clearcoat: 1, clearcoatRoughness: .2, normalTexture: {type: 'noise', scale: 16, octaves: 1}}, {...wall, sheen: .9, sheenColor: [.4, .6, 1], sheenRoughness: .4, baseColorTexture: {type: 'checker', scale: 32, colorA: '#a03050', colorB: '#401020'}}]);
}

const SOLIDS = [
  {id: 'a-box', position: [-1.35, .75, 0], rotation: [20, 32, 0], primitive: {kind: 'box', width: 1, height: .8, depth: .7}},
  {id: 'b-ball', position: [0, .75, 0], rotation: [15, -20, 10], primitive: {kind: 'sphere', radius: .52}},
  {id: 'c-tin', position: [1.3, .75, 0], rotation: [35, 40, 8], primitive: {kind: 'cylinder', radius: .45, height: .85}},
  {id: 'd-pill', position: [-1.35, -.65, 0], rotation: [10, 25, -12], primitive: {kind: 'capsule', radius: .34, halfHeight: .3}},
  {id: 'e-sign', position: [0, -.65, 0], rotation: [-12, 30, 0], primitive: {kind: 'quad', width: 1, height: .8}},
  {id: 'f-tray', position: [1.3, -.65, 0], rotation: [48, 20, 0], primitive: {kind: 'plane', width: 1.1, depth: .8}}];
const AHEAD = [0, .1, 5.2], ABOVE = [1.6, 3.6, -3.4], seen = (position, fov = 34) => ({kind: 'perspective', fov, near: .1, far: 30, position, target: [0, .05, 0]});
/** Every solid in the same material, from one side then from the other. */
function solids(name, material, textures, lights, more = {}) {
  const scene = position => ({version: '2', camera: seen(position), lights, textures, materials: [{id: 'worn', ...material}],
    nodes: SOLIDS.map(node => ({...structuredClone(node), material: 'worn', ...(more[node.id] ?? {})}))});
  return [{name: name + '-ahead', scene: scene(AHEAD)}, {name: name + '-above', scene: scene(ABOVE)}];
}
/** Clouds that are alike from no side: which way a texture goes round each solid, and where it starts. They have no seam, for a browser reads a little beyond an edge. */
const clouds = (id, scale, seed, colorA, colorB) => texture(id, 'noise', {scale, seed, octaves: 1, colorA, colorB});
const wrapped = () => solids('wrapped', {roughness: 1, doubleSided: true, baseColorTexture: 'clouds', emissive: [.5, .1, 0], emissiveTexture: 'glow'}, [clouds('clouds', 5, 21, '#103890', '#fff8d0'), clouds('glow', 3, 8, '#000000', '#ffffff')], [even(1.4), sun([.3, -.5, -1], 1.2)]);
const RELIEF = texture('relief', 'noise', {scale: 4, octaves: 1, seed: 11});
/** The same slopes on each: which way is along the texture, which way is across, and which is out. */
const embossed = () => solids('embossed', {baseColor: [.75, .7, .6], roughness: .7, doubleSided: true, normalTexture: 'relief', normalScale: 2.5}, [RELIEF], [even(.3), sun([.8, -.3, -.6], 2.6), sun([-.5, -.4, .9], 1.4, [.6, .8, 1])]);
/** By its place in the object and not by its coordinates: turned, stretched, and one that has none. */
function projected() {
  const material = {baseColor: [.9, .9, .85], roughness: .9, mapping: 'triplanar', mappingScale: .8, baseColorTexture: 'clouds', normalTexture: 'relief', normalScale: 1.8, roughnessTexture: 'patches'};
  const textures = [clouds('clouds', 5, 34, '#902808', '#f8f0d8'), RELIEF, clouds('patches', 2, 1, '#ffffff', '#505050')];
  const stretched = {'a-box': {scale: [1.1, .8, 1.3]}, 'b-ball': {scale: [1, .75, 1.1]}, 'd-pill': {instances: [{position: [-.35, 0, 0], scale: [.8, 1, .8]}, {position: [.4, .1, .1], rotation: [0, 0, 40], scale: [.9, .7, 1.1]}]}};
  const [ahead, above] = solids('projected', material, textures, [even(.5), sun([.5, -.6, -.8], 2.2), sun([-.4, -.6, .9], 1.2, [.7, .8, 1])], stretched);
  for (const {scene} of [ahead, above]) scene.nodes[2] = {id: 'c-sheet', material: 'worn', position: [1.3, .75, 0], rotation: [-15, 30, 5], mesh: sheet({n: 8, m: 6, width: 1.2, height: 1, rise: .12, uvs: false})};
  return [ahead, above];
}
/** What lies over a surface: a varnish, smooth or not, with a relief under it; the fibres of a cloth; one over the other. */
function layered() {
  const kinds = [{baseColor: [.5, .06, .04], roughness: .6, clearcoat: 1, clearcoatRoughness: .15}, {baseColor: [.1, .2, .4], roughness: .5, clearcoat: .7, clearcoatRoughness: .4, normalTexture: 'relief', normalScale: 2},
    {baseColor: [.25, .1, .3], roughness: .9, sheen: 1, sheenColor: [.9, .7, 1], sheenRoughness: .35}, {baseColor: [.1, .25, .12], roughness: .8, sheen: .6, sheenColor: [1, .9, .4], sheenRoughness: .8, clearcoat: .5}];
  const nodes = kinds.flatMap((_, k) => [
    {id: `a-ball-${k}`, material: `m${k}`, position: [(k - 1.5) * 1.12, .68, 0], primitive: {kind: 'sphere', radius: .5}},
    {id: `b-sheet-${k}`, material: `m${k}`, position: [(k - 1.5) * 1.12, -.62, 0], rotation: [-10, 12, 0], mesh: sheet({n: 8, m: 8, width: 1, height: 1.1, rise: .14})}]);
  return [{name: 'layered', scene: {version: '2', camera: seen([.3, .5, 5.2]), lights: [even(.5), sun([.4, -.7, -1], 2), lamp([-.4, .2, 2.4], 6)], textures: [RELIEF], materials: kinds.map((kind, k) => ({id: `m${k}`, ...kind})), nodes}}];
}
/** Colours of their own at each corner of a sheet, seen from both sides, with a texture and a relief over them. */
function painted() {
  const colors = (s, t) => [.2 + .8 * s, .3 + .7 * t, 1 - .7 * s * t];
  const scene = position => ({version: '2', camera: seen(position), lights: [even(.6), sun([.5, -.5, -1], 2), sun([.4, -.4, 1], 1.6, [.8, .9, 1])], textures: [texture('bands', 'stripes', {angle: 90, scale: 4, colorA: '#ffffff', colorB: '#707070'}), RELIEF],
    materials: [{id: 'paint', roughness: .55, vertexColors: true, doubleSided: true, baseColorTexture: 'bands', normalTexture: 'relief', normalScale: 1.5}], nodes: [{id: 'a-sheet', material: 'paint', mesh: sheet({colors})}]});
  return [{name: 'painted-front', scene: scene([.4, .5, 5])}, {name: 'painted-behind', scene: scene([-.6, .8, -5])}];
}
/** What is not there: holes that let the light through too, and what a texture only half hides. */
function cut() {
  const holes = (id, more) => texture(id, 'dots', {scale: 3, jitter: 0, radius: .32, cutout: true, colorA: '#e0b050', colorB: '#000000', ...more});
  const scene = {version: '2', camera: seen([.6, 2.4, 5], 36), lights: [even(.7), sun([.35, -1, -.45], 2.4, [1, .95, .85], {castsShadow: true, shadowExtent: 3})],
    textures: [holes('holes'), holes('across', {scale: 2}), texture('veil', 'checker', {scale: 3, cutout: true, colorA: '#4080ff', colorB: '#ffffff'})],
    materials: [{id: 'floor', baseColor: [.75, .75, .7], roughness: 1}, {id: 'grid', roughness: .9, doubleSided: true, alphaMode: 'mask', alphaCutoff: .5, baseColorTexture: 'holes'},
      {id: 'crate', roughness: .9, doubleSided: true, alphaMode: 'mask', alphaCutoff: .5, baseColorTexture: 'across', mapping: 'triplanar', mappingScale: 1.1}, {id: 'veil', roughness: .8, alphaMode: 'blend', opacity: .8, baseColorTexture: 'veil'}],
    nodes: [{id: 'a-floor', material: 'floor', position: [0, -.9, 0], receivesShadow: true, castsShadow: false, primitive: {kind: 'plane', width: 6, depth: 5}},
      {id: 'b-grid', material: 'grid', position: [-1.1, -.1, 0], rotation: [-20, 15, 0], castsShadow: true, receivesShadow: false, primitive: {kind: 'quad', width: 1.3, height: 1.3}},
      {id: 'c-crate', material: 'crate', position: [.35, -.35, .1], rotation: [0, 30, 0], castsShadow: true, receivesShadow: false, primitive: {kind: 'box', width: .8, height: .8, depth: .8}},
      {id: 'd-veil', material: 'veil', position: [1.45, -.1, .2], rotation: [0, -25, 0], castsShadow: false, receivesShadow: false, primitive: {kind: 'quad', width: 1, height: 1.2}}]};
  // The same grid and crate out of sight, under a lamp that sends what goes through them to where one looks, from above.
  const shade = {...structuredClone(scene), camera: {kind: 'orthographic', left: -1.6, right: 1.6, bottom: -1.2, top: 1.2, near: .1, far: 8, position: [1, 4, 0], target: [1, 0, 0], up: [0, 0, -1]}, lights: [even(.7), sun([1, -1, 0], 3, [1, .95, .85], {castsShadow: true, shadowExtent: 1.6})]};
  shade.materials = shade.materials.slice(0, 3); shade.textures = shade.textures.slice(0, 2);
  shade.nodes = [{...shade.nodes[0], position: [0, 0, 0]}, {...shade.nodes[1], position: [-1.5, 1.7, -.55], rotation: [-90, 0, 0], primitive: {kind: 'quad', width: 1.1, height: 1}}, {...shade.nodes[2], position: [-1.6, 1.75, .62], rotation: [0, 0, 0], primitive: {kind: 'box', width: .9, height: .4, depth: .9}}];
  return [{name: 'cut', slack: .5, scene}, {name: 'cut-shade', slack: .5, scene: shade}];
}

/** Light from a hundredth to eight times white, through each curve of tones, and an empty background beside it. */
function toned() {
  const steps = [[.01, '#ffffff'], [.05, '#ff8040'], [.18, '#ffffff'], [.4, '#40ff80'], [.75, '#ffffff'], [1, '#4060ff'], [1.6, '#ffc060'], [2.5, '#ff2020'], [4, '#ffffff'], [6, '#3080ff'], [8, '#ffe0a0']];
  const {scene} = board('tones', [], steps.map(([emissiveIntensity, emissive]) => ({baseColor: [0, 0, 0], roughness: 1, ior: 1, emissive, emissiveIntensity})));
  return ['none', 'linear', 'reinhard', 'aces', 'neutral', 'agx'].map(toneMapping => ({name: 'tones-' + toneMapping, again: true, scene: {...scene, environment: {toneMapping, exposure: 1.3, sky: {mode: 'color', zenith: '#7088b8'}}}}));
}
/** Things further and further away on a floor, and a veil before the nearest: a fog that starts and ends, and one that is everywhere. */
function foggy() {
  const nodes = [{id: 'a-floor', material: 'floor', position: [0, -1, -8], primitive: {kind: 'plane', width: 14, depth: 22}}, ...[0, 1, 2, 3, 4, 5].map(k => ({id: `b-post-${k}`, material: k % 2 ? 'red' : 'blue', position: [(k % 2 ? 1 : -1) * (.9 + .35 * k), 0, 1 - 3 * k], rotation: [0, 20 * k, 0], primitive: k % 3 ? {kind: 'box', width: 1, height: 2, depth: 1} : {kind: 'sphere', radius: .9}})),
    {id: 'c-veil', material: 'veil', position: [.2, .1, 2.6], primitive: {kind: 'quad', width: 1.4, height: 1}}];
  const scene = {version: '2', camera: seen([0, .9, 6], 50), lights: [even(.8), sun([.5, -1, -.6], 2)], materials: [{id: 'floor', baseColor: [.5, .5, .45], roughness: 1}, {id: 'red', baseColor: [.7, .15, .1], roughness: .5}, {id: 'blue', baseColor: [.1, .2, .6], roughness: .6}, {id: 'veil', baseColor: [.2, .8, .4], roughness: 1, opacity: .4}], nodes};
  return [{name: 'fog-between', again: true, scene: {...scene, environment: {fog: {mode: 'linear', near: 4, far: 16, color: '#a0b8d0'}}}}, {name: 'fog-dense', again: true, scene: {...scene, environment: {fog: {mode: 'exp2', density: .09, color: '#c0a080'}, toneMapping: 'aces', exposure: 1.4, sky: {mode: 'gradient', zenith: '#203860', horizon: '#c0a080', ground: '#403020'}}}}];
}
const DAY = {mode: 'procedural', turbidity: 3, sunDirection: [.5, .6, -1], sunIntensity: 1.2}, EVENING = {mode: 'procedural', turbidity: 12, sunDirection: [-.35, .06, -1], sunIntensity: 2};
const SLOPE = {mode: 'gradient', zenith: '#2050b0', horizon: '#ffe8c0', ground: '#302418'};
/** Each sky by itself, over the horizon and under it, with something small to stand before it. */
function skies() {
  const scene = (target, sky, more = {}) => ({version: '2', camera: {kind: 'perspective', fov: 80, near: .1, far: 50, position: [0, 0, 0], target}, lights: [even(1)], environment: {sky, ...more}, materials: [{id: 'mark', baseColor: [.6, .2, .2], roughness: 1}], nodes: [{id: 'a-mark', material: 'mark', position: target.map(value => 3 * value / Math.hypot(...target)), primitive: {kind: 'sphere', radius: .3}}]});
  const tones = {toneMapping: 'aces', exposure: .6};
  // To an eye that looks one way only, the sky is of one colour.
  const straight = scene([.4, .5, -1], SLOPE);
  straight.camera = {kind: 'orthographic', position: [0, 0, 0], target: [.4, .5, -1], near: .1, far: 50, left: -2.4, right: 2.4, bottom: -1.8, top: 1.8};
  straight.nodes = Array.from({length: 12}, (_, k) => ({id: 'a-mark-' + String(k).padStart(2, '0'), material: 'mark', position: [2 + 1.1 * (k % 4 - 1.5), 2.5 + 1.1 * ((k >> 2) - 1), -5], rotation: [25 * k, 40, 0], primitive: k % 2 ? {kind: 'sphere', radius: .4} : {kind: 'box', width: .6, height: .6, depth: .6}}));
  return [{name: 'sky-straight', scene: straight}, {name: 'sky-slope', scene: scene([.2, .15, -1], SLOPE)}, {name: 'sky-slope-under', scene: scene([.5, -.8, .6], SLOPE)}, {name: 'sky-day', again: true, scene: scene([.1, .5, -1], DAY, tones)}, {name: 'sky-day-away', scene: scene([-.3, .3, 1], DAY, tones)}, {name: 'sky-evening', scene: scene([-.2, .15, -1], EVENING, tones)}];
}
/** What a sky lights: a surface of each roughness, a metal, a varnish, a cloth; no lamp but its own sun. */
function skylit() {
  const kinds = [{baseColor: [.7, .7, .7], roughness: 1}, {baseColor: [.6, .1, .08], roughness: .35}, {baseColor: [.1, .3, .6], roughness: .12}, {baseColor: [.9, .7, .4], metallic: 1, roughness: 1}, {baseColor: [.3, .05, .3], roughness: .7, clearcoat: 1, clearcoatRoughness: .1}, {baseColor: [.15, .1, .3], roughness: .9, sheen: 1, sheenColor: [.8, .9, 1], sheenRoughness: .4}];
  const lit = (sky, more) => ({version: '2', camera: seen([0, .3, 5.2]), lights: [], environment: {sky, environmentLighting: {source: 'sky', ...more}, toneMapping: 'neutral'}, materials: kinds.map((kind, k) => ({id: `m${k}`, ...kind})),
    nodes: kinds.map((_, k) => ({id: `a-${k}`, material: `m${k}`, position: [(k % 3 - 1) * 1.35, k < 3 ? .72 : -.72, 0], rotation: [20 * k, 35, 10 * k], primitive: k % 2 ? {kind: 'box', width: .85, height: .85, depth: .85} : {kind: 'sphere', radius: .58}}))});
  const metal = (sky, roughness) => ({...lit(sky, {intensity: .8}), materials: [{id: 'm', baseColor: [.95, .8, .6], metallic: 1, roughness}], nodes: [{id: 'a-ball', material: 'm', primitive: {kind: 'sphere', radius: 1.3}}]});
  return [{name: 'lit-by-slope', scene: lit(SLOPE, {intensity: 1.2})}, {name: 'lit-by-day', scene: lit(DAY, {intensity: .5})}, {name: 'lit-by-one-colour', scene: lit({mode: 'color', zenith: '#8090c0'}, {})}, {name: 'lit-metal', scene: metal(SLOPE, .3)}, {name: 'lit-metal-by-day', scene: metal({...DAY, sunDirection: [.6, .5, .7]}, .15)}];
}

/** A clear body with nothing but a sky around it: each solid whose sides are known, a sheet that lets most of the light through, and rough ones. The page follows the light through it. */
function clear() {
  const fog = {mode: 'linear', near: 2, far: 9, color: '#a0b8d0'};
  const scene = (name, sky, kind, primitive, more) => ({name: 'clear-' + name, light: 'followed', scene: {version: '2', camera: seen([0, .4, 5.2], 22), lights: [], environment: {sky, environmentLighting: {source: 'sky', intensity: .7}, toneMapping: 'neutral', ...more},
    materials: [{id: 'm', baseColor: [1, 1, 1], roughness: 0, transmission: 1, thickness: 1, ...kind}], nodes: [{id: 'a-body', material: 'm', rotation: [20, 35, 10], primitive}]}});
  const block = {kind: 'box', width: 1, height: 1, depth: 1}, ball = {kind: 'sphere', radius: .75}, ice = {ior: 1.45, attenuationColor: [.4, .8, .7], attenuationDistance: 1};
  const rod = {kind: 'cylinder', radius: .5, height: 1.2}, capsule = {kind: 'capsule', radius: .42, halfHeight: .4};
  return [scene('rod', SLOPE, ice, rod), scene('capsule', SLOPE, {ior: 1.5}, capsule), scene('rough-capsule', SLOPE, {...ice, roughness: .5}, capsule), scene('block', SLOPE, {ior: 1.5}, block), scene('sheet', SLOPE, {ior: 1.33, transmission: .6, baseColor: [.8, .3, .2]}, {kind: 'box', width: 1.4, height: .06, depth: 1.4}), scene('rough', SLOPE, {ior: 1.5, roughness: .35}, block), scene('ball', SLOPE, ice, ball),
    scene('block-by-day', DAY, {ior: 1.5}, block), scene('ball-by-day', DAY, ice, ball), scene('block-in-fog', SLOPE, ice, block, {fog})];
}

/** Every kind of lamp over a few solids, and every way to say where these are: one in another, turned by angles or by a quaternion, stretched, repeated, hidden, wound the other way. */
function placed() {
  const wide = {kind: 'perspective', fov: 40, near: .5, far: 20, position: [.4, 1.5, 5], target: [0, -.1, 0], up: [.08, 1, 0]};
  const nodes = [{id: 'a-floor', material: 'floor', position: [0, -.85, 0], receivesShadow: true, primitive: {kind: 'plane', width: 7, depth: 6}},
    {id: 'b-base', material: 'red', position: [-1.1, -.45, .2], rotation: [0, 25, 0], castsShadow: true, receivesShadow: true, primitive: {kind: 'box', width: .9, height: .8, depth: .9}}, {id: 'c-top', parent: 'b-base', material: 'plain', position: [.1, .65, 0], rotation: [0, 0, 20], scale: [1, .7, 1.2], castsShadow: true, primitive: {kind: 'sphere', radius: .4}},
    {id: 'd-row', material: 'blue', position: [.2, -.6, .3], rotation: [0, -15, 0], instances: [{position: [0, 0, 0]}, {position: [.55, .1, -.2], rotation: [20, 0, 30], scale: .8}, {position: [1.05, .15, 0], scale: [.7, 1.4, .7]}], primitive: {kind: 'cylinder', radius: .2, height: .5}},
    {id: 'e-arrow', material: 'gold', position: [.3, .55, -.2], quaternion: [0, 0, -.5, .8660254037844386], primitive: {kind: 'arrow', length: 1.6, radius: .06}}, {id: 'f-hidden', material: 'red', visible: false, castsShadow: true, primitive: {kind: 'box', width: 3, height: 3, depth: 3}},
    {id: 'g-fan', position: [1.5, .35, -.4], rotation: [0, -30, 0], mesh: {positions: [-.4, -.4, 0, .4, -.4, .1, .5, .4, 0, -.3, .5, .2], indices: [0, 2, 1, 0, 3, 2], winding: 'cw', material: 'green'}}];
  const materials = [{id: 'floor', baseColor: [.7, .68, .6], roughness: .9}, {id: 'red', baseColor: '#b03020', roughness: .5}, {id: 'plain', baseColor: '#ccd', roughness: .35}, {id: 'blue', baseColor: '#2050a0', roughness: .6, alphaMode: 'opaque'}, {id: 'gold', baseColor: '#d0a040', roughness: .4}, {id: 'green', baseColor: '#30a050', roughness: .8}];
  const spot = {kind: 'spot', color: '#ffe0b0', intensity: 30, position: [-1.5, 2.6, 2], direction: [.6, -1, -.7], angle: 26, penumbra: .4, distance: 9, decay: 1.6}, dome = {kind: 'hemisphere', skyColor: '#a0c0ff', groundColor: '#604020', intensity: .9};
  return [{name: 'placed', scene: {version: '2', title: 'Placed', caption: 'Every lamp, every place', camera: wide, lights: [dome, spot, {...lamp([1.8, 1.1, 1.4], 5, '#c0ffd0'), distance: 5, decay: 2.2}], materials, nodes}}];
}

// What follows is only seen by a ray: the page draws it as the tracer does when it is `traced`.
export const traced = (name, scene, more = {}) => ({name, light: 'traced', scene, ...more}), CHECKS = texture('checks', 'checker', {scale: 8, colorA: '#e8e0d0', colorB: '#40506a'});
/** A floor of tiles a metre wide under a lamp that casts shadows, and some colours to be seen in something else. */
export function room(nodes, materials, more = {}, textures = []) {
  return {version: '2', camera: seen([.5, 1.2, 5], 38), lights: [even(.5), sun([.5, -1, -.7], 2.2, [1, .95, .85], {castsShadow: true, shadowExtent: 4}), lamp([-1.6, 1.8, 2], 5)], textures: [CHECKS, ...textures],
    materials: [{id: 'floor', roughness: .9, baseColorTexture: 'checks'}, {id: 'red', baseColor: [.7, .1, .06], roughness: .5}, {id: 'blue', baseColor: [.06, .15, .6], roughness: .4}, {id: 'white', baseColor: [.8, .8, .8], roughness: 1}, ...materials],
    nodes: [{id: 'a-floor', material: 'floor', position: [0, -.8, 0], receivesShadow: true, primitive: {kind: 'plane', width: 8, depth: 8}}, ...nodes.map(node => ({castsShadow: true, receivesShadow: true, ...node}))], ...more};
}
/** Arrows, with an edge where the shaft ends, where the head begins and at its point: from its point, from its side, and from behind. */
function arrows() {
  const arrow = (id, material, position, rotation, length, radius) => ({id, material, position, rotation, castsShadow: false, primitive: {kind: 'arrow', length, radius}});
  return [{name: 'arrows', scene: room([arrow('b-near', 'white', [-1.1, .25, .8], [60, 0, 20], 1.9, .2), arrow('c-aside', 'red', [.55, .1, .2], [0, 0, -65], 1.8, .16), arrow('d-behind', 'blue', [1.2, .7, .3], [-65, 0, 25], 1.7, .2)], [])}];
}
/** What metals show of the scene: smooth and less so, all or half of one, one in another, wherever it is seen from. */
function mirrors() {
  const metal = (id, roughness, baseColor = [.95, .93, .9], more = {}) => ({id, baseColor, metallic: 1, roughness, ...more}), props = [{id: 'p-red', material: 'red', position: [-.5, -.5, 1.3], primitive: {kind: 'box', width: .5, height: .6, depth: .5}}, {id: 'q-blue', material: 'blue', position: [.75, -.45, 1.1], primitive: {kind: 'sphere', radius: .35}}];
  const shapes = [{id: 'b-ball', material: 'smooth', position: [-1.35, .1, -.3], primitive: {kind: 'sphere', radius: .8}}, {id: 'c-block', material: 'gold', position: [.2, 0, -.6], rotation: [0, 35, 0], primitive: {kind: 'box', width: .9, height: 1.5, depth: .7}}, {id: 'd-rod', material: 'dull', position: [1.35, -.1, -.2], rotation: [10, 0, -15], primitive: {kind: 'cylinder', radius: .35, height: 1.3}},
    {id: 'e-pill', material: 'half', position: [.2, 1, .2], rotation: [0, 0, 70], primitive: {kind: 'capsule', radius: .2, halfHeight: .35}}, {id: 'f-arrow', material: 'smooth', position: [-.35, -.35, .5], rotation: [0, 0, -40], primitive: {kind: 'arrow', length: 1, radius: .06}}];
  const kinds = [metal('smooth', 0), metal('gold', .12, [1, .75, .35]), metal('dull', .5), {id: 'half', baseColor: [.5, .6, .4], metallic: .6, roughness: .2}];
  // Two that face each other a little askew, and a thing between them: it comes again and again.
  const facing = room([{id: 'b-left', material: 'smooth', position: [-1.3, .2, -.3], rotation: [0, 78, 0], primitive: {kind: 'quad', width: 3, height: 2}}, {id: 'c-right', material: 'smooth', position: [1.3, .2, -.3], rotation: [0, -84, 0], primitive: {kind: 'quad', width: 3, height: 2}}, {id: 'p-red', material: 'red', position: [.1, -.3, .2], rotation: [0, 20, 0], primitive: {kind: 'box', width: .45, height: 1, depth: .3}}], [metal('smooth', 0, [.9, .95, .92])]);
  const worn = room([{id: 'b-sheet', material: 'worn', position: [-.85, .3, -.4], rotation: [-8, 18, 0], mesh: sheet({n: 10, m: 8, width: 1.7, height: 1.6, rise: .12, colors: (s, t) => [1, .6 + .4 * s, .4 + .6 * t]})}, {id: 'c-tiles', material: 'tiles', position: [1, .3, -.5], rotation: [0, -25, 0], primitive: {kind: 'quad', width: 1.5, height: 1.6}}, {id: 'd-veil', material: 'veil', position: [.3, .1, .9], primitive: {kind: 'quad', width: .8, height: 1}}, ...props],
    [{id: 'worn', metallic: 1, roughness: .1, vertexColors: true, doubleSided: true, normalTexture: 'relief', normalScale: .5}, {id: 'tiles', baseColor: [.9, .8, .7], metallic: 1, roughness: .05, metallicTexture: 'bands', clearcoat: .5}, {id: 'veil', baseColor: [.2, .9, .5], opacity: .4, roughness: 1, doubleSided: true}], {}, [RELIEF, texture('bands', 'stripes', {scale: 4, angle: 0, colorA: '#0000ff', colorB: '#000000'})]);
  const sky = {lights: [], environment: {sky: DAY, environmentLighting: {source: 'sky', intensity: .5}, toneMapping: 'aces', exposure: .35}}, fog = {environment: {sky: SLOPE, fog: {mode: 'linear', near: 3, far: 11, color: '#c8c0b0'}}};
  return [traced('mirror-room', room([...shapes, ...props], kinds)), traced('mirror-facing', facing), traced('mirror-worn', worn), traced('mirror-by-day', room([...shapes.slice(0, 3), ...props], kinds.slice(0, 3), sky)), traced('mirror-in-fog', room([...shapes.slice(0, 2), ...props], kinds.slice(0, 2), fog))];
}
/** The faces of a body of eight, wound outwards, each with corners of its own. */
function eight(size) {
  const ends = [[1, 0, 0], [0, 1, 0], [0, 0, 1]], positions = [];
  for (const x of [1, -1]) for (const y of [1, -1]) for (const z of [1, -1]) { const corners = [ends[0].map(v => v * x), ends[1].map(v => v * y), ends[2].map(v => v * z)]; positions.push(...(x * y * z > 0 ? corners : [corners[0], corners[2], corners[1]]).flat().map(v => v * size)); }
  return {positions, indices: Array.from({length: 24}, (_, k) => k)};
}
/** Clear bodies with a scene around them: one behind another, one in another, what only they show, their shade without a gathered light, a veil before and behind. */
function glasses() {
  const glass = (id, more = {}) => ({id, baseColor: [1, 1, 1], roughness: 0, transmission: 1, thickness: 1, ior: 1.5, ...more}), ice = glass('ice', {attenuationColor: [.5, .85, .8], attenuationDistance: .8}), rose = glass('rose', {ior: 1.4, attenuationColor: [.95, .4, .45], attenuationDistance: .6}), plain = glass('plain');
  // The red one stands behind the wall for the eye, not for the ball.
  const row = room([{id: 'b-ball', material: 'plain', position: [-.5, -.05, 1.2], primitive: {kind: 'sphere', radius: .6}}, {id: 'c-block', material: 'ice', position: [-.1, 0, -.2], rotation: [0, 25, 0], primitive: {kind: 'box', width: 1, height: 1.5, depth: .5}}, {id: 'd-rod', material: 'rose', position: [.75, 0, .5], primitive: {kind: 'cylinder', radius: .4, height: 1.5}}, {id: 'p-wall', material: 'white', position: [.6, .3, -1.4], primitive: {kind: 'box', width: 3.4, height: 2.2, depth: .1}}, {id: 'q-red', material: 'red', position: [-1.7, -.2, -.6], primitive: {kind: 'sphere', radius: .5}}, {id: 'r-blue', material: 'blue', position: [.2, .5, -1.1], primitive: {kind: 'box', width: .5, height: .5, depth: .3}}], [plain, ice, rose]);
  const within = room([{id: 'b-water', material: 'water', position: [0, 0, 0], rotation: [0, 20, 0], primitive: {kind: 'box', width: 2.2, height: 1.5, depth: 1.2}}, {id: 'c-ball', material: 'plain', position: [-.5, .1, .1], primitive: {kind: 'sphere', radius: .4}}, {id: 'd-air', material: 'air', position: [.55, .25, .05], primitive: {kind: 'sphere', radius: .3}}, {id: 'e-stone', material: 'red', position: [.15, -.45, .1], rotation: [0, 40, 0], primitive: {kind: 'box', width: .4, height: .4, depth: .4}}, {id: 'f-seed', material: 'air', position: [-.5, .1, .1], primitive: {kind: 'capsule', radius: .1, halfHeight: .1}}, {id: 'p-blue', material: 'blue', position: [.9, -.3, -1.4], primitive: {kind: 'sphere', radius: .5}}], [glass('water', {ior: 1.33, attenuationColor: [.7, .9, .95], attenuationDistance: 1.5}), plain, glass('air', {ior: 1})]);
  const shade = room([{id: 'b-ball', material: 'ice', position: [-1, .2, .2], primitive: {kind: 'sphere', radius: .5}}, {id: 'c-block', material: 'rose', position: [.1, .3, -.3], rotation: [10, 30, 0], primitive: {kind: 'box', width: .7, height: .7, depth: .7}}, {id: 'd-sheet', material: 'leaf', position: [.8, .9, .3], rotation: [0, 0, 12], primitive: {kind: 'box', width: 1.2, height: .05, depth: .9}}, {id: 'e-post', material: 'white', position: [1.1, -.3, .2], primitive: {kind: 'cylinder', radius: .15, height: 1}}], [ice, rose, glass('leaf', {baseColor: [.4, .9, .3], transmission: .8, ior: 1.2})], {camera: seen([.4, 3, 4], 40)});
  const shapes = room([{id: 'b-gem', material: 'ice', position: [-1.1, 0, .1], rotation: [10, 25, 5], mesh: eight(.75)}, {id: 'c-arrow', material: 'rose', position: [.1, .1, .2], rotation: [0, 20, -25], primitive: {kind: 'arrow', length: 1.7, radius: .16}}, {id: 'd-pill', material: 'frost', position: [1.2, 0, 0], rotation: [15, 0, 20], primitive: {kind: 'capsule', radius: .35, halfHeight: .4}}, {id: 'p-blue', material: 'blue', position: [.3, -.3, -1.2], primitive: {kind: 'box', width: 2.4, height: .5, depth: .3}}], [ice, rose, glass('frost', {roughness: .4, ior: 1.45})]);
  const veils = room([{id: 'b-pane', material: 'veil', position: [-.6, .1, 1.1], rotation: [0, 15, 0], primitive: {kind: 'quad', width: 1, height: 1.2}}, {id: 'c-ball', material: 'plain', position: [-.4, 0, .2], primitive: {kind: 'sphere', radius: .65}}, {id: 'd-pane', material: 'veil', position: [.4, .2, -.7], primitive: {kind: 'quad', width: 1.6, height: 1.4}}, {id: 'e-mirror', material: 'smooth', position: [1.2, .2, -.4], rotation: [0, -35, 0], primitive: {kind: 'quad', width: 1.2, height: 1.6}}, {id: 'f-block', material: 'ice', position: [.75, -.35, .8], rotation: [0, 30, 0], primitive: {kind: 'box', width: .6, height: .8, depth: .6}}], [plain, ice, {id: 'veil', baseColor: [.9, .5, .1], opacity: .35, roughness: .8, doubleSided: true}, {id: 'smooth', baseColor: [.92, .92, .95], metallic: 1, roughness: 0}]);
  // The eye is in the water, and looks out of it past what stands in it.
  const inside = room([{id: 'b-water', material: 'water', position: [.2, .5, 3.4], primitive: {kind: 'box', width: 5, height: 2.4, depth: 4.4}}, {id: 'c-air', material: 'air', position: [-.5, .7, 2.2], primitive: {kind: 'sphere', radius: .35}}, {id: 'd-stone', material: 'red', position: [.7, .2, 2.4], rotation: [10, 30, 0], primitive: {kind: 'box', width: .5, height: .6, depth: .5}}, {id: 'p-blue', material: 'blue', position: [-.2, -.1, -.6], primitive: {kind: 'sphere', radius: .7}}], [glass('water', {ior: 1.33, attenuationColor: [.6, .85, .9], attenuationDistance: 2}), glass('air', {ior: 1})]);
  return [traced('glass-row', row), traced('glass-within', within), traced('glass-shade', shade), traced('glass-shapes', shapes), traced('glass-and-veils', veils), traced('glass-from-inside', inside)];
}
/** The shade of each solid on a floor, straight from above: its edge is where the lamp's is, whatever the page would draw it on. And solids seen by level rays, whose highlights are as narrow as a pixel. */
function edged() {
  const level = (half, more) => ({kind: 'orthographic', left: -half * 4 / 3, right: half * 4 / 3, bottom: -half, top: half, near: .1, far: 12, ...more}), high = {position: [1.6, 5, 0], target: [1.6, 0, 0], up: [0, 0, -1]};
  const shapes = [{primitive: {kind: 'box', width: .6, height: .5, depth: .4}, rotation: [20, 30, 0]}, {primitive: {kind: 'sphere', radius: .33}}, {primitive: {kind: 'cylinder', radius: .22, height: .7}, rotation: [60, 0, 35]}, {primitive: {kind: 'capsule', radius: .16, halfHeight: .25}, rotation: [0, 0, 50]}, {primitive: {kind: 'arrow', length: .9, radius: .06}, rotation: [70, 20, 0]}, {mesh: eight(.36), rotation: [10, 25, 0]}, {primitive: {kind: 'quad', width: .6, height: .6}, rotation: [-60, 10, 0]}, {mesh: sheet({n: 6, m: 6, width: .7, height: .6, rise: .1, uvs: false}), rotation: [-80, 0, 0]}];
  const shade = {version: '2', camera: level(1.15, high), lights: [even(.4), sun([1, -1, .1], 2.5, [1, .95, .85], {castsShadow: true, shadowExtent: 4})], materials: [{id: 'floor', baseColor: [.8, .8, .8], roughness: 1}, {id: 'thing', baseColor: [.5, .5, .5], roughness: 1, doubleSided: true}],
    nodes: [{id: 'a-floor', material: 'floor', position: [1.6, 0, 0], receivesShadow: true, primitive: {kind: 'plane', width: 4, depth: 3}}, ...shapes.map((shape, k) => ({id: 'b-' + k, material: 'thing', position: [-2.9 + .78 * (k % 4) + (k < 4 ? 0 : .1), 3.4, k < 4 ? -.95 : .25], castsShadow: true, ...shape})),
      // Two that stand in the way and cast nothing, the second behind the floor that it would shade.
      {id: 'c-none', material: 'thing', position: [-2.5, 3.4, -.35], primitive: {kind: 'sphere', radius: .25}}, {id: 'd-under', material: 'thing', position: [2.8, -1.1, .1], castsShadow: true, primitive: {kind: 'box', width: .8, height: .4, depth: .8}}]};
  const [{scene}] = solids('level', {baseColor: [.5, .45, .4], roughness: .06, doubleSided: true}, [], [even(.3), sun([.4, -.6, -1], 2.4), lamp([.5, .8, 2.5], 6)]);
  scene.nodes.push({id: 'g-dart', material: 'worn', position: [0, 0, .7], rotation: [30, 20, -60], primitive: {kind: 'arrow', length: 1.5, radius: .12}});
  return [traced('shade-edges', shade), traced('level-solids', {...scene, camera: level(1.5, {position: [.6, .9, 5], target: [0, .05, 0]})})];
}

/** A ball of few flat sides that is shaded as a round one: some of them look away from a lamp where it says that they do not. */
function lump(radius, around = 7, up = 5) {
  const normals = [], indices = [];
  for (let j = 0; j <= up; j++) for (let i = 0; i <= around; i++) { const a = 2 * Math.PI * i / around, b = Math.PI * j / up; normals.push(Math.sin(b) * Math.sin(a), Math.cos(b), Math.sin(b) * Math.cos(a)); }
  for (let j = 0; j < up; j++) for (let i = 0; i < around; i++) { const at = (around + 1) * j + i, under = at + around + 1; if (j) indices.push(at, under, at + 1); if (j < up - 1) indices.push(at + 1, under, under + 1); }
  return {positions: normals.map(v => v * radius), normals, indices};
}
/** The shadow of a lamp whose edge is mixed: on a floor, a wall and what is round or leans, and in the square that the lamp shades alone. */
function shaded() {
  const lit = (direction, shadow, more = {}) => ({lights: [even(.4), sun(direction, 2.6, [1, .95, .85], {castsShadow: true, shadowExtent: 4, shadow, ...more})]}), wide = {softness: 16, mapSize: 512};
  const props = [{id: 'b-block', material: 'white', position: [-.9, -.35, -.3], rotation: [0, 30, 0], primitive: {kind: 'box', width: .8, height: .9, depth: .6}}, {id: 'c-post', material: 'red', position: [.55, -.1, .5], primitive: {kind: 'cylinder', radius: .08, height: 1.4}}, {id: 'd-ball', material: 'blue', position: [.2, .75, -.4], primitive: {kind: 'sphere', radius: .35}}, {id: 'e-wall', material: 'white', position: [.5, .3, -1.9], primitive: {kind: 'box', width: 4.4, height: 2.2, depth: .1}}];
  const leaf = {id: 'leaf', baseColor: [.4, .6, .2], roughness: 1, doubleSided: true};
  const leans = [{id: 'b-ball', material: 'white', position: [-1.1, -.1, 0], primitive: {kind: 'sphere', radius: .7}}, {id: 'c-pill', material: 'white', position: [.35, -.3, .7], rotation: [0, 0, 75], primitive: {kind: 'capsule', radius: .3, halfHeight: .5}}, {id: 'd-sheet', material: 'leaf', position: [1.1, .1, -.6], rotation: [-55, 20, 0], mesh: sheet({n: 14, m: 10, width: 1.6, height: 1.4, rise: .12})}, {id: 'e-bar', material: 'red', position: [-.2, 1.2, .3], rotation: [0, 20, 5], primitive: {kind: 'box', width: 3, height: .12, depth: .12}}, {id: 'f-dart', material: 'blue', position: [.2, .9, -.8], rotation: [0, 0, -70], primitive: {kind: 'arrow', length: 1.4, radius: .07}}, {id: 'g-lump', material: 'white', position: [1.35, -.3, 1], rotation: [0, 20, 10], mesh: lump(.45)}];
  // The first stands twice as high as the lamp of a page is held to be, and the second higher than its shadows go; the floor is wider than they are.
  const near = {...room([{id: 'b-high', material: 'red', position: [-.6, 9, 0], primitive: {kind: 'box', width: .8, height: .2, depth: 1}}, {id: 'c-higher', material: 'red', position: [.5, 17, 0], primitive: {kind: 'box', width: .8, height: .2, depth: 1}}, {id: 'd-post', material: 'white', position: [1.4, -.3, .6], primitive: {kind: 'box', width: .2, height: 1, depth: .2}}], []), camera: {position: [.2, 5.8, 3.4], target: [0, -.8, .1], fov: 50, near: .1, far: 60}}, aside = {position: [-3.1, 3.3, 3], target: [-.1, -.7, 0], fov: 40, near: .1, far: 60};
  return [{name: 'shade-soft', scene: {...room(props, []), ...lit([.5, -1, -.45], wide)}}, {name: 'shade-soft-leans', scene: {...room(leans, [leaf]), ...lit([-.8, -1, -.5], wide)}}, // The sheet that leans is on the map of the lamp itself, and stands across its parts.
    {name: 'shade-soft-overhead', scene: {...room([...props, {id: 'f-leaf', material: 'leaf', position: [1.25, -.1, .9], rotation: [-35, -15, 0], primitive: {kind: 'quad', width: .9, height: 1.1}}], [leaf]), ...lit([0, -1, 0], {softness: 6, mapSize: 256}, {intensity: 2.3})}},
    {name: 'shade-soft-narrow', scene: {...room(props, []), ...lit([.5, -1, -.45], {softness: 2, bias: -.0002, cascades: 2})}}, {name: 'shade-within', scene: {...near, ...lit([0, -1, 0], wide, {shadowExtent: 1.5})}}, {name: 'shade-within-hard', scene: {...near, camera: aside, ...lit([.1, -1, 0], undefined, {shadowExtent: 1.5, intensity: 2.2})}},
    // Faces that look away from a lamp by a little, and say otherwise by their relief or as parts of something round.
    ...[undefined, wide].map((shadow, k) => ({name: k ? 'shade-soft-away' : 'shade-away', scene: {...room([{id: 'b-lump', material: 'white', position: [-1.1, .1, .3], rotation: [0, k ? 40 : 0, 0], mesh: lump(.85)}, {id: 'c-block', material: 'rugged', position: [.6, 0, -.1], rotation: [0, 12, 4], primitive: {kind: 'box', width: 1.1, height: 1.5, depth: .7}}, {id: 'd-ball', material: 'rugged', position: [1.7, -.3, .8], primitive: {kind: 'sphere', radius: .45}}, {id: 'e-both', material: 'both', position: [k ? .2 : -.1, -.35, 1.6], mesh: lump(.4)}], [{id: 'rugged', baseColor: [.8, .75, .7], roughness: .9, normalTexture: 'relief', normalScale: 1.5}, {id: 'both', baseColor: [.8, .6, .4], roughness: 1, doubleSided: true}], {}, [RELIEF]), ...lit([.9, -.5, -.12], shadow)}})),
    // The same from so near that a part of the map is wider than a pixel, with nothing cast in sight but what each casts on itself.
    {name: 'shade-near', scene: {...room([{id: 'b-ball', material: 'rugged', position: [-.05, .85, .3], primitive: {kind: 'sphere', radius: .45}}, {id: 'c-lump', material: 'white', position: [.05, -.1, .3], rotation: [0, 40, 0], mesh: lump(.42)}, {id: 'd-leaf', material: 'both', position: [-.92, -.25, .3], rotation: [-6, -8, 0], mesh: sheet({n: 6, m: 5, width: .66, height: .56, rise: .035})}], [{id: 'rugged', baseColor: [.8, .75, .7], roughness: .9, normalTexture: 'relief', normalScale: 1.5}, {id: 'both', baseColor: [.8, .6, .4], roughness: 1, doubleSided: true}], {}, [RELIEF]), camera: {position: [.5, .5, 2.9], target: [0, .38, .3], fov: 40, near: .1, far: 60}, ...lit([.9, -.5, -.3], {mapSize: 512})}},
    // In a mirror, under glass and behind a veil that casts.
    traced('shade-soft-turned', {...room([...props.slice(0, 3), {id: 'e-mirror', material: 'smooth', position: [.5, .3, -1.9], rotation: [0, -12, 0], primitive: {kind: 'quad', width: 3.6, height: 2.2}}, {id: 'f-gem', material: 'rose', position: [1.2, .1, .2], primitive: {kind: 'sphere', radius: .4}}], [{id: 'smooth', baseColor: [.95, .93, .9], metallic: 1, roughness: 0}, {id: 'rose', transmission: .9, thickness: 1, ior: 1.3, roughness: 0, attenuationColor: '#e06070', attenuationDistance: .6}]), ...lit([.5, -1, -.45], wide)})];
}

/** What comes after a picture, each by itself and all at once, over things of plain matter that lean on one another and cast no shadow. The page looks at one place of each pixel, as the tracer does. What glows has flat sides: a pixel more or less of it, where triangles stand for something round, is seen over the whole picture. */
function finished() {
  const props = [{id: 'b-block', material: 'white', position: [-.7, -.3, -.6], rotation: [0, 30, 0], primitive: {kind: 'box', width: 1, height: 1, depth: 1}}, {id: 'c-ball', material: 'red', position: [.35, -.4, .1], primitive: {kind: 'sphere', radius: .4}}, {id: 'd-wall', material: 'white', position: [.6, .1, -1.6], primitive: {kind: 'box', width: 3.6, height: 1.8, depth: .3}}, {id: 'e-lamp', material: 'glow', position: [1.1, .15, -.7], rotation: [15, 35, 0], primitive: {kind: 'box', width: .45, height: .5, depth: .45}}, {id: 'f-post', material: 'blue', position: [-.1, -.4, 1.6], rotation: [0, 20, 0], primitive: {kind: 'box', width: .25, height: .8, depth: .25}}];
  const scene = room(props, [{id: 'glow', baseColor: [.2, .2, .2], emissive: '#ffb060', emissiveIntensity: 3}], {lights: [even(.5), sun([.5, -1, -.7], 2.2, [1, .95, .85]), lamp([-1.6, 1.8, 2], 5)]}), level = {...scene, camera: {kind: 'orthographic', left: -2.4, right: 2.4, bottom: -1.5, top: 2.1, near: .1, far: 14, position: [2.2, 2.4, 6], target: [0, -.2, 0]}};
  const frame = (name, post, more = {}, seen = scene) => ({name: 'finish-' + name, samples: 1, scene: {...seen, ...more, post}});
  const colours = {grading: {saturation: .6, contrast: 1.25, brightness: .04, temperature: .5, tint: -.4}, vignette: {strength: .7}}, bloom = {strength: .35, radius: .6, threshold: .7}, tones = {environment: {toneMapping: 'aces', exposure: 1.1}};
  return [frame('colours', colours, tones), {...frame('grain', {grain: {strength: .3}}), time: 12.35}, frame('contour', {outline: {width: 1.4, color: '#3080a0'}}), frame('bloom', {bloom}, tones), frame('occlusion', {ssao: {radius: .8, intensity: 1.2, samples: 18}}), frame('occlusion-level', {ssao: {radius: .5, samples: 40}}, {}, level),
    frame('focus', {dof: {focus: 4.6, aperture: .01, maxBlur: .04}}), frame('focus-level', {dof: {focus: 5.5, aperture: .008, maxBlur: .05}}, {}, level),
    // The picture before showed one of them elsewhere: what was bright there is still seen.
    {...frame('trail', {motionBlur: {strength: .8}}), before: {id: 'e-lamp', position: [-.2, .9, -.7]}}, {...frame('all', {ssao: {radius: .6}, dof: {focus: 5, aperture: .006, maxBlur: .02}, bloom, motionBlur: {}, outline: {width: 1, color: [.02, .02, .05]}, ...colours, grain: {}}, tones), time: .7},
    // On something so large and round that the triangles which stand for it are a hand's breadth under it: how far it is is told by the ray.
    {...frame('hill', {ssao: {radius: .6, intensity: 1.2}}, {nodes: [{id: 'a-hill', material: 'white', position: [0, -12.8, 0], primitive: {kind: 'sphere', radius: 12}}, ...scene.nodes.slice(1)]}), light: 'traced'},
    // How far things are is that of the middle of a pixel, whatever the colours are of.
    {...frame('by-four', {ssao: {radius: .7}, dof: {focus: 5, aperture: .008, maxBlur: .03}}), rays: 4}];
}

/** What is light and nothing else, where rays go: in mirrors, through clear bodies, past veils, and in the air of a scene. */
function rays(frame) {
  const turned = (name, effects, scene, more = {}) => frame(name, effects, {light: 'traced', time: 2.35, ...more}, scene), smooth = {id: 'smooth', baseColor: [.95, .93, .9], metallic: 1, roughness: 0}, wall = {id: 'b-mirror', material: 'smooth', position: [-.4, .4, -1.6], rotation: [0, 14, 0], primitive: {kind: 'quad', width: 3.6, height: 2.6}};
  const sparks = {id: 'sparks', kind: 'particles', position: [.6, 0, .6], seed: 11, emitter: 'sphere', radius: .5, rate: 16, lifetime: 1.6, speed: [.1, .3], sizeOverLife: [.3, .4, .1], alphaOverLife: [1, .8, .2], colorOverLife: ['#ffe080', '#ff6020'], sprite: 'star'}, sign = {id: 'sign', kind: 'billboards', icon: 'arrow', size: .8, position: [-.9, .3, .3], color: '#30b0f0'}, mark = {id: 'mark', kind: 'decals', size: [1.4, 1.4], position: [.2, -.8, .4], pattern: 'cross', color: '#40e080'};
  const pool = {id: 'pool', kind: 'water', position: [0, -.6, -.2], size: [5, 4], segments: 8, waveHeight: .06, waveLength: 1.3, depth: .6, opacity: .7}, haze = {id: 'haze', kind: 'volume', position: [.9, .4, -.4], size: [1.6, 1.6, 1.2], density: .9, noise: .7, color: '#ffe8d0'}, rim = {id: 'rim', kind: 'glow', attach: 'c-ball', color: '#40a0ff', intensity: 1.4, power: 1.5, scale: 1.2};
  const ball = {id: 'c-ball', material: 'red', position: [1.1, -.3, .2], primitive: {kind: 'sphere', radius: .45}}, glass = {id: 'glass', transmission: .95, thickness: 1, roughness: 0, ior: 1.4, attenuationColor: '#60c0a0', attenuationDistance: 1.2};
  const clear = [{id: 'b-lens', material: 'glass', position: [-.7, .1, .6], primitive: {kind: 'sphere', radius: .7}}, {id: 'd-case', material: 'glass', position: [.95, 0, .3], rotation: [0, 25, 0], primitive: {kind: 'box', width: 1, height: 1.3, depth: 1}}, {id: 'f-back', material: 'blue', position: [0, -.2, -1.6], primitive: {kind: 'box', width: 3, height: 1, depth: .3}}];
  const veils = [{id: 'c-veil', material: 'veil', position: [-.7, .1, .9], primitive: {kind: 'quad', width: 1, height: 1.2}}, {id: 'd-cut', material: 'cut', position: [.8, .1, .9], primitive: {kind: 'quad', width: 1.1, height: 1.3}}, {id: 'f-back', material: 'blue', position: [0, -.2, -1.6], primitive: {kind: 'box', width: 3, height: 1, depth: .3}}], behind = [{...sparks, position: [-.6, .2, -.3]}, {...sign, position: [.8, .1, -.2]}, {...mark, position: [0, -.8, 0]}];
  const inside = {...sparks, id: 'within', position: [.95, 0, .3], radius: .3, sizeOverLife: [.25, .3]}, air = [{...sparks, position: [-1, .3, -.4]}, {...sign, position: [1.2, .6, -1]}, mark, {...rim, attach: 'c-ball'}];
  return [turned('mirrored', [{...sparks, position: [.5, .5, -.3]}, sign, mark, rim], room([wall, ball], [smooth])), turned('mirrored-water', [pool], room([wall, ball], [smooth])), turned('mirrored-mist', [haze], room([wall, ball], [smooth])),
    turned('through-glass', [{...sparks, position: [-.7, .3, -.6]}, {...sign, position: [.9, .2, -.9]}, mark, inside], room(clear, [glass])), turned('through-rough-glass', [{...sign, position: [-.7, .1, -.5]}, inside], room(clear, [{...glass, roughness: .35}])),
    // The eye is in a body that takes some of the light, and all of this with it.
    turned('in-glass', [{...sign, position: [-.5, .6, 2.2]}, {...sparks, position: [.6, .2, 0]}], {...room([ball, {id: 'z-around', material: 'glass', position: [0, 1, 4.6], primitive: {kind: 'box', width: 5, height: 4, depth: 6.5}}], [glass])}),
    // Of two that are as far the later one in the document is over the other: a sign and a mark that are in one plane, then a mark and a sign.
    turned('as-far', [{...sign, icon: 'disc', position: [-.75, .3, 0]}, {...mark, size: [1, 1], position: [-.4, .3, -.003], normal: [0, 0, 1]}, {...mark, id: 'under', size: [1, 1], position: [.45, .3, -.003], normal: [0, 0, 1]}, {...sign, id: 'over', icon: 'disc', position: [.8, .3, 0]}, {...sparks, position: [0, -.5, .3]}], {...room([], []), camera: {position: [0, 0, 5], target: [0, 0, 0], fov: 40, near: .1, far: 60}}),
    turned('past-a-veil', behind, room(veils, [{id: 'veil', baseColor: [.2, .9, .5], opacity: .4, roughness: 1, doubleSided: true}, {id: 'cut', baseColor: [.9, .8, .2], baseColorTexture: 'holes', alphaMode: 'mask', alphaCutoff: .5, doubleSided: true}], {}, [texture('holes', 'dots', {scale: 3, seed: 4, radius: .35, cutout: true, colorA: '#60a0e0', colorB: '#000000'})])),
    frame('in-fog', air, {time: 2.35}, room([ball], [], {environment: {sky: SLOPE, fog: {mode: 'linear', near: 3, far: 9, color: '#c8c0b0'}}})), frame('by-day', air, {time: 2.35}, room([ball, {id: 'd-steel', material: 'smooth', position: [-.4, .1, .4], primitive: {kind: 'sphere', radius: .5}}], [{...smooth, roughness: .2}], {lights: [], environment: {sky: DAY, environmentLighting: {source: 'sky', intensity: .5}, toneMapping: 'aces', exposure: .35}}))];
}
/** The rims of every shape, turned, stretched, one in another, twice on one, and of a mesh that a ray enters more than once. */
function shells(frame) {
  const at = (id, position, primitive, more = {}) => ({id, material: 'white', position, primitive, ...more}), rim = (attach, more = {}) => ({id: 'rim-' + attach, kind: 'glow', attach, color: '#40a0ff', intensity: 1.2, power: 1.2, scale: 1.25, ...more});
  const shapes = [at('b-pill', [-1.6, .5, 0], {kind: 'capsule', radius: .25, halfHeight: .4}, {rotation: [0, 0, 30]}), at('c-rod', [-.6, .5, 0], {kind: 'cylinder', radius: .3, height: .9}, {rotation: [40, 0, 0]}), at('d-arrow', [.4, .5, 0], {kind: 'arrow', length: 1.3, radius: .09}, {rotation: [20, 0, -50]}), at('e-card', [1.5, .5, 0], {kind: 'quad', width: .8, height: 1}, {rotation: [0, 50, 0]}),
    at('f-egg', [-.9, -.4, .8], {kind: 'sphere', radius: .4}, {scale: [1.4, .7, 1], rotation: [0, 0, 20]}), at('g-on-it', [0, 1, 0], {kind: 'box', width: .4, height: .4, depth: .4}, {parent: 'f-egg'}), {id: 'h-sheet', material: 'white', position: [1, -.3, .8], rotation: [-80, 0, 0], mesh: sheet({n: 8, m: 6, width: 1.3, height: .9, rise: .7})}];
  // It points at the eye and past it: one looks through the shell of its head, then through that of its shaft.
  const large = at('d-arrow', [.1, .35, .6], {kind: 'arrow', length: 1.8, radius: .2}, {rotation: [55, 0, -25]});
  return [frame('shells', [rim('b-pill'), rim('c-rod', {color: '#ff8040'}), rim('e-card', {scale: 1.1}), rim('f-egg', {color: '#40ff80'}), rim('f-egg', {id: 'rim-again', color: '#ff40ff', intensity: .5}), rim('g-on-it'), rim('h-sheet', {scale: 1.3, intensity: 2, power: .8})], {}, room(shapes, [])), frame('shell-of-an-arrow', [rim('d-arrow', {scale: 1.4, power: .5, intensity: .8})], {}, room([shapes[0], large], []))];
}
/** One in another and one through another: what is nearer is over what is further, whatever each of them is. */
function together(frame) {
  const props = [{id: 'c-crate', material: 'red', position: [-1, -.45, -.4], rotation: [0, 30, 0], primitive: {kind: 'box', width: .6, height: .6, depth: .6}}, {id: 'd-pole', material: 'white', position: [1.1, -.2, .2], primitive: {kind: 'cylinder', radius: .12, height: 1.4}}, {id: 'e-deep', material: 'blue', position: [.1, -.72, .9], primitive: {kind: 'box', width: .7, height: .15, depth: .5}}], scene = room(props, [], {lights: [even(.6), sun([.5, -1, -.7], 2, [1, .95, .85])]});
  const smoke = {id: 'smoke', kind: 'particles', position: [-.1, -.2, 0], seed: 5, emitter: 'box', extent: [.9, .5, .9], rate: 12, lifetime: 2, speed: [0, .2], sizeOverLife: [.5, .8], alphaOverLife: [.9, .5], colorOverLife: ['#406080', '#d0d8e0'], sprite: 'smoke'}, fire = {id: 'fire', kind: 'particles', position: [0, -.1, .1], seed: 8, emitter: 'sphere', radius: .8, rate: 16, lifetime: 1.5, speed: [0, .3], sizeOverLife: [.3, .4], alphaOverLife: [1, .4], colorOverLife: ['#ffe080', '#ff4010'], blend: 'additive'};
  const beads = {...fire, id: 'beads', seed: 31, blend: 'normal', colorOverLife: ['#30c0a0', '#f0f040']}, sign = {id: 'sign', kind: 'billboards', icon: 'ring', size: .7, position: [.4, .1, .3], color: '#ff40c0'}, fog = {id: 'fog', kind: 'volume', seed: 2, position: [.1, -.1, .1], size: [2.6, 1.3, 1.6], density: .8, noise: .7, color: '#e0e8f0'};
  const sea = {id: 'sea', kind: 'water', seed: 4, position: [0, -.35, .3], size: [3.6, 3], segments: 10, waveHeight: .06, waveLength: 1.4, foam: .5, depth: .7, opacity: .6}, mark = {id: 'mark', kind: 'decals', size: [2.4, 1.6], position: [-.2, -.8, .6], pattern: 'splat', seed: 3, color: '#c02010'}, rim = {id: 'rim', kind: 'glow', attach: 'c-crate', color: '#40a0ff', intensity: 1.4, power: 1.2, scale: 1.3}, far = {...fog, id: 'far', seed: 9, position: [0, .1, -1.8], size: [4, 1.6, .8], color: '#ffd0a0'};
  // A pane that faces the picture is as far everywhere, as a square is.
  const {position, target = [0, 0, 0]} = scene.camera, [x, y, z] = position.map((v, k) => v - target[k]), turn = Math.atan2(x, z) / 2, tilt = -Math.atan2(y, Math.hypot(x, z)) / 2;
  const facing = [Math.cos(turn) * Math.sin(tilt), Math.sin(turn) * Math.cos(tilt), -Math.sin(turn) * Math.sin(tilt), Math.cos(turn) * Math.cos(tilt)];
  const pane = {id: 'b-pane', material: 'pane', position: [0, -.1, .15], quaternion: facing, primitive: {kind: 'quad', width: 1.6, height: 1.2}}, veil = {id: 'pane', baseColor: [.2, .9, .5], opacity: .35, roughness: 1, doubleSided: true};
  return [frame('one-smoke-in-another', [smoke, beads, fire], {time: 2.6}, scene), frame('in-mist', [fog, far, beads, sign, mark, rim], {time: 2.6}, scene), frame('in-mist-level', [fog, beads, sign], {time: 2.6}, {...scene, camera: {kind: 'orthographic', left: -2.2, right: 2.2, bottom: -1.3, top: 2, near: .1, far: 14, position: [1.4, 1.8, 6], target: [0, -.2, 0]}}),
    frame('under-water', [sea, beads, mark, sign, rim], {time: 2.6}, scene), frame('together', [sea, smoke, fire, fog, sign, mark, rim, far], {time: 2.6}, scene), frame('about-a-pane', [smoke, beads, sign, mark], {time: 2.6}, room([...props, pane], [veil], {lights: [even(.6), sun([.5, -1, -.7], 2, [1, .95, .85])]}))];
}
/** Emitters that share a budget by who comes first, and all that an emitter may say of what it sends. */
function budgets(frame) {
  const stream = (id, x, more = {}) => ({id, kind: 'particles', position: [x, -.4, .4], seed: 21, rate: 14, lifetime: 1.5, speed: [.7, .9], sizeOverLife: [.2, .35], alphaOverLife: [1, .6], ...more}), scene = {...room([], [])};
  return [frame('budget', [stream('first', -1.2, {priority: 2, colorOverLife: ['#ff4040', '#ffff40'], sprite: 'star'}), stream('second', 0, {priority: 1, emitter: 'cone', angle: 20, direction: [.3, 1, .1], colorOverLife: ['#40ff40', '#ffffff']}), stream('last', 1.2, {colorOverLife: ['#4040ff', '#ffffff'], sprite: 'smoke'})], {time: 2.9}, {...scene, effectLimits: {maxParticles: 34}})];
}

/** What is light and nothing else, each kind by itself: over things that stand before it and behind it, and never one through another, which only a ray puts in order. */
function affected() {
  const props = [{id: 'c-ball', material: 'red', position: [-.9, -.25, .3], primitive: {kind: 'sphere', radius: .55}}, {id: 'd-block', material: 'white', position: [1.05, -.2, -.5], rotation: [0, 30, 0], scale: [1, 1.2, .8], primitive: {kind: 'box', width: .9, height: .9, depth: .9}}, {id: 'f-post', material: 'blue', position: [.15, -.3, 1.2], rotation: [0, 20, 0], primitive: {kind: 'box', width: .2, height: 1, depth: .2}}];
  const scene = room(props, [], {lights: [even(.5), sun([.5, -1, -.7], 2.2, [1, .95, .85])]}), level = {...scene, camera: {kind: 'orthographic', left: -2.4, right: 2.4, bottom: -1.5, top: 2.1, near: .1, far: 14, position: [2.2, 2.4, 6], target: [0, -.2, 0]}};
  const frame = (name, effects, more = {}, seen = scene) => ({name: 'effect-' + name, samples: 1, scene: {...seen, effects}, ...more});
  const sparks = {id: 'sparks', kind: 'particles', attach: 'd-block', position: [0, .6, 0], seed: 11, emitter: 'cone', angle: 35, rate: 24, lifetime: 1.6, speed: [.6, 1.3], gravity: [0, -.8, 0], sizeOverLife: [.25, .4, .1], alphaOverLife: [1, .8, 0], colorOverLife: ['#ffe080', '#ff6020'], sprite: 'star', blend: 'additive'};
  const puffs = {id: 'puffs', kind: 'particles', position: [-1.1, .5, -.6], seed: 5, emitter: 'box', extent: [.5, .3, .4], rate: 12, lifetime: 2, speed: [0, .3], sizeOverLife: [.5, .9], alphaOverLife: [.9, .5], colorOverLife: ['#406080', '#d0d8e0'], sprite: 'smoke'}, beads = {id: 'beads', kind: 'particles', position: [.1, 1, .2], seed: 3, emitter: 'sphere', radius: .5, rate: 20, lifetime: 2, speed: [0, .1], sizeOverLife: [.35, .2], alphaOverLife: [1, .7], colorOverLife: ['#30c0a0', '#f0f040', '#c03060']};
  const laid = [{id: 'a', kind: 'decals', size: [1.6, 1.2], position: [-.2, -.8, 1], rotation: 30, pattern: 'splat', seed: 9, color: '#c02010'}, {id: 'b', kind: 'decals', size: [.7, .7], attach: 'd-block', position: [0, 0, .45], normal: [0, 0, 1], rotation: 20, pattern: 'cross', color: '#2050d0', opacity: .8}, {id: 'c', kind: 'decals', size: [1.2, 1.2], position: [1.6, -.8, 1.3], pattern: 'ring', color: '#ffd040', blend: 'additive'}, {id: 'd', kind: 'decals', size: [2, 1.4], position: [-1.6, .6, -2.1], normal: [0, 0, 1], color: '#40e080', opacity: .7}];
  const signs = ['disc', 'star', 'ring', 'cross', 'arrow'].map((icon, k) => ({id: 'sign-' + icon, kind: 'billboards', icon, size: .6, position: [-1.8 + .85 * k, 1.05 - .12 * k, .4 - .2 * k], color: ['#e04020', '#f0c020', '#30b0f0', '#80d040', '#ffffff'][k], opacity: 1 - .1 * k})).concat({id: 'held', kind: 'billboards', icon: 'ring', attach: 'd-block', position: [0, 0, .9], size: .5, color: '#ff40c0', blend: 'additive'});
  const sea = {id: 'sea', kind: 'water', seed: 4, position: [.2, -.55, .4], size: [4.4, 3.2], segments: 12, waveHeight: .12, waveLength: 1.6, windDirection: 25, foam: .8, depth: 1, opacity: .8}, mist = {id: 'mist', kind: 'volume', seed: 2, position: [-.5, .1, .2], size: [2, 1.6, 1.6], density: 1.1, noise: .8, shafts: .6, lightDirection: [.3, -.4, .8], color: '#e0e8f0'};
  const rims = [{id: 'ball-rim', kind: 'glow', attach: 'c-ball', color: '#40a0ff', intensity: 1.4, power: 1.5, scale: 1.15}, {id: 'block-rim', kind: 'glow', attach: 'd-block', color: '#ffb040', intensity: 1, power: 1, scale: 1.2}], wake = {id: 'wake', kind: 'trails', attach: 'c-ball', segments: 6, duration: 1.5, width: .5, color: '#60ffc0', opacity: .9};
  const steps = [[-2, .9, -.6], [-1.6, 1.2, -.4], [-.9, 1.1, -.2], [-.3, .7, 0], [.2, .9, .3]].map((position, k) => ({id: 'c-ball', position, time: .3 * k}));
  return [frame('sparks', [sparks], {time: 2.35}), frame('puffs', [puffs], {time: 3.1}), frame('beads', [beads], {time: 2.7}), frame('beads-level', [beads], {time: 2.7}, level), frame('laid', laid), frame('signs', [...signs, {id: 'put-out', kind: 'billboards', icon: 'disc', size: 2, position: [0, .4, 2], enabled: false}]), frame('water', [sea], {time: 1.7}), frame('water-level', [sea], {time: 1.7}, {...level, camera: {...level.camera, zoom: 1.15}}),
    // From just over it a wave hides those behind it, which are drawn after it from that side: the crests run across the view.
    frame('water-along', [{...sea, waveSpeed: 2, color: '#70c0a0', absorptionColor: '#402010', skyColor: '#ffd8a0', horizonColor: '#c05030'}], {time: 1.7}, {...scene, camera: {position: [-2.3, -.25, 1.2], target: [.4, -.55, .4], fov: 50, near: .1, far: 60}}),
    // From under it there is none: waves have one side.
    frame('water-from-below', [{...sea, position: [0, .5, 0]}], {time: 1.7}, {...scene, camera: {position: [.3, -.3, 4.4], target: [0, .5, 0], fov: 48, near: .1, far: 60}}), frame('mist', [mist], {time: 4}), frame('mist-level', [mist], {time: 4}, level),
    // The eye is in it.
    frame('mist-around', [{...mist, position: [0, 0, 2], size: [6, 4, 9], density: .15, attach: 'd-block'}]), frame('rims', rims), frame('rims-level', rims, {}, level), frame('trail', [wake], {time: 1.5, before: steps}), frame('trail-that-adds', [{...wake, width: 1, blend: 'additive', color: '#4060c0'}], {time: 1.5, before: steps}, level),
    // Seen by a ray that was turned: in a mirror, through glass and in it, and in what glass is seen by; past a veil and a hole.
    ...rays(frame), ...shells(frame), ...budgets(frame), ...together(frame),
    // Shown through a curve of tones, and before everything that comes after a picture: how far things are is without them, but for the water.
    {...frame('finished', [{...(({attach, ...free}) => free)(sparks), position: [-1, .6, -.4]}, sea], {time: 2.35}, {...scene, environment: {toneMapping: 'aces', exposure: 1.2}, post: {ssao: {radius: .5}, dof: {focus: 5, aperture: .01, maxBlur: .03}, bloom: {strength: .3, threshold: .8}}})}];
}

/** A world that has run (`../one-scene`), as it stands at some of its ticks: every shape, what hangs from it, an asset that fell. */
function lived() {
  const moments = JSON.parse(readFileSync(new URL('../one-scene/moments.json', import.meta.url), 'utf8')), source = oneScene();
  return moments.map(({tick, poses}) => ({name: 'one-scene-' + tick, scene: posed(source, poses)}));
}

/**
 * Every frame: its name, its document, and how far in pixels what it shows may be from its place. One that is drawn `again` is
 * with a finish that changes nothing; `light` is how the page draws it first, by its own materials unless that is said. Then it
 * is `traced`, and drawn by the view that has no Three. `samples` is how many places of a pixel the page looks at, four unless
 * that is said, `time` the moment it is of, and `before` where one of its nodes was in the picture before, or in each of those
 * before and when. `rays` is how many
 * the tracer and the view follow for a pixel, one unless that is said: a page has no such thing.
 */
export const frames = () => [patterns(), matters(), ...wrapped(), ...embossed(), ...projected(), ...layered(), ...painted(), ...cut(), ...toned(), ...foggy(), ...skies(), ...skylit(), ...clear(), ...placed(), ...arrows(), ...mirrors(), ...glasses(), ...edged(), ...shaded(), ...finished(), ...affected(), ...shown(), ...lived()].map(({slack = 1 / 8, ...frame}) => ({...frame, slack}));

/** What a frame costs is measured on these: a room with things of plain matter in it, the same under a lamp with a soft shadow, one with a crowd of them and a sheet of many triangles, one with every kind of effect but a trail, a thousand sparks and puffs among them, and the same without. */
export function measured() {
  const plain = frames().find(({name}) => name === 'mirror-room').scene, crowded = structuredClone(plain);
  for (const material of plain.materials) if (material.metallic) Object.assign(material, {metallic: 0, roughness: .6});
  const at = k => (k * .6180339887498949) % 1, kinds = [{kind: 'box', width: .22, height: .3, depth: .2}, {kind: 'sphere', radius: .14}, {kind: 'cylinder', radius: .1, height: .3}, {kind: 'capsule', radius: .08, halfHeight: .1}], names = ['red', 'blue', 'white', 'gold'];
  crowded.materials = crowded.materials.map(material => material.id === 'gold' ? {...material, metallic: 0, roughness: .4} : material);
  crowded.nodes = [crowded.nodes[0], ...Array.from({length: 200}, (_, k) => ({id: 'n-' + String(k).padStart(3, '0'), material: names[k % 4], position: [6 * at(k) - 3, -.6 + 1.6 * at(3 * k + 1), 3 * at(7 * k + 2) - 2.2], rotation: [90 * at(k + 5), 90 * at(k + 9), 0], castsShadow: true, receivesShadow: true, primitive: kinds[k % 4]})),
    {id: 'r-gravel', material: 'white', castsShadow: true, receivesShadow: true, primitive: {kind: 'sphere', radius: .03}, instances: Array.from({length: 1000}, (_, k) => ({position: [7 * at(k) - 3.5, -.77, 5 * at(5 * k + 3) - 2.5]}))},
    {id: 's-sheet', material: 'red', position: [0, 1.5, -2.4], castsShadow: true, receivesShadow: true, mesh: sheet({n: 120, m: 60, width: 5, height: 1.6, rise: .1, uvs: false})}];
  const smoky = frames().find(({name}) => name === 'effect-together').scene;
  for (const effect of smoky.effects) if (effect.kind === 'particles') effect.rate = Math.round(500 / effect.lifetime);
  return {plain, soft: {...plain, lights: plain.lights.map(light => light.castsShadow ? {...light, shadow: {softness: 12}} : light)}, crowded, smoky, clear: {...smoky, effects: []}};
}
/** One of those scenes as a host changes it once it is mounted (`stage.change`), and the document that says the same from the start. */
export function changed() {
  const {scene} = frames().find(({name}) => name === 'mirror-room'), material = (id, more) => Object.assign(scene.materials.find(m => m.id === id), more), node = (id, more) => Object.assign(scene.nodes.find(n => n.id === id), more);
  material('red', {baseColor: [.1, .6, .2], roughness: .2}); material('dull', {metallic: 0, clearcoat: .8}); material('blue', {transmission: 1, thickness: 1, ior: 1.4, attenuationColor: [.4, .6, .95], attenuationDistance: .5});
  node('p-red', {position: [-.2, -.4, 1.5], scale: [1, 1.4, 1]}); node('e-pill', {visible: false}); node('c-block', {castsShadow: false});
  Object.assign(scene.lights[1], {intensity: 1.4, direction: [-.4, -1, -.3]}); scene.lights[2].intensity = 9;
  const toward = scene.lights[1].direction.map(value => -5 * value / Math.hypot(...scene.lights[1].direction));
  return {of: 'mirror-room', scene, edits: {nodes: {'p-red': {position: [-.2, -.4, 1.5], scale: [1, 1.4, 1], material: {color: [.1, .6, .2], roughness: .2}}, 'e-pill': {visible: false}, 'c-block': {castShadow: false}, 'd-rod': {material: {metalness: 0, clearcoat: .8}}, 'q-blue': {material: {transmission: 1, ior: 1.4, attenuationColor: [.4, .6, .95], attenuationDistance: .5}}},
    lamps: {1: {intensity: 1.4, position: toward}, 2: {intensity: 9}}}};
}

// What the graphics processor is given of a texture, for every pattern and every use, told by a sum over its bytes.
export const USAGES = ['color', 'data', 'normal'];
export const PATTERNS = [
  {type: 'solid', color: '#c04a2a'}, {type: 'checker'}, {type: 'checker', scale: 5, cutout: true}, {type: 'gradient', colorA: '#ff2010', colorB: '#1040ff'}, {type: 'noise'}, {type: 'noise', scale: 7, seed: 991, octaves: 6}, {type: 'noise', scale: 64, seed: 0, octaves: 1},
  {type: 'voronoi'}, {type: 'voronoi', scale: 3, seed: 77, jitter: 0}, {type: 'bricks'}, {type: 'bricks', scale: 1, mortar: .4}, {type: 'bricks', scale: 9, mortar: .02}, {type: 'stripes'}, {type: 'stripes', scale: 11, angle: 37.5}, {type: 'stripes', scale: 4, angle: 90, cutout: true},
  {type: 'dots'}, {type: 'dots', scale: 5, seed: 12, radius: .5, jitter: 1, cutout: true}, {type: 'wood'}, {type: 'wood', scale: 17, seed: 40, octaves: 2, turbulence: 4}, {type: 'marble'}, {type: 'marble', scale: 3, seed: 8, octaves: 5, turbulence: 0}];
/** FNV-1a, 32 bits. */
export function sum(bytes) {
  let h = 0x811c9dc5;
  for (const byte of bytes) h = Math.imul(h ^ byte, 0x01000193) >>> 0;
  return h;
}
