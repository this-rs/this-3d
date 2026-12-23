// One document, two engines: small scenes in which everything that a document can say of a surface shows. Three draws them
// in a browser, the Rust tracer beside it, and `witness.mjs` holds one picture against the other, pixel for pixel.
//
// Where a pattern is finer than a pixel no two rasterisers agree, so the panels are drawn at one texel for each pixel, their
// centres on one another, and what is round wears patterns that are wide.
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

/**
 * Every frame: its name, its document, and how far in pixels what it shows may be from its place. One that is drawn `again` is
 * with a finish that changes nothing; `light` is how the page draws clear bodies.
 */
export const frames = () => [patterns(), matters(), ...wrapped(), ...embossed(), ...projected(), ...layered(), ...painted(), ...cut(), ...toned(), ...foggy(), ...skies(), ...skylit(), ...clear()].map(({slack = 1 / 8, ...frame}) => ({...frame, slack}));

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
