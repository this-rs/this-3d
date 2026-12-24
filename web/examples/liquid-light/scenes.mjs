// The frames that hold the drawing of a liquid to account: a wavy film over a striped bed, seen through and reflecting; a
// rough film over the edge of a light and a dark plate; the light of a lamp that a film gathers on a floor; and three thick
// bodies of glass in the same lamp, that say how far this goes for any shape.
import {filmMaterial, filmVolumeMesh} from '../../presentation/film-scene.js';
import {LIQUID, gathered, keeps, roughFace} from './laws.mjs';

/** The tracer's colours are stored as whole numbers of this, up to 65535 of them. */
export const COLOUR_UNIT = 2.5e-5;
const RADIANS = Math.PI / 180;
const glow = (id, colour) => ({id, baseColor: [0, 0, 0], roughness: 1, emissive: colour});
const box = (id, position, size, material, more = {}) => ({id, position, primitive: {kind: 'box', width: size[0], height: size[1], depth: size[2]}, material, ...more});
const liquid = (more = {}) => ({...filmMaterial({id: 'liquid', ...LIQUID, attenuationColor: [...LIQUID.attenuationColor]}), ...more});
const dark = {kind: 'ambient', intensity: 0};
const round = (values, unit) => values.map(value => Math.round(value / unit) * unit).map(value => Number(value.toPrecision(9)));

/** The films, told once for all the frames they are in: by name in place of a mesh. */
export function films() {
  const mesh = (nx, ny, dx, dy, thick) => {
    const {positions, normals, indices} = filmVolumeMesh({nx, ny, dx, dy, thickness: Array.from({length: nx * ny}, (_, c) => thick((c % nx + .5) * dx, (Math.floor(c / nx) + .5) * dy))}, {normals: true});
    return {positions: round(positions, 1e-8), normals: round(normals, 1e-7), indices};
  };
  return {
    ripples: mesh(48, 24, .005, .005, (x, z) => 4e-3 + 1e-3 * Math.sin(2 * Math.PI * x / .06) * Math.cos(2 * Math.PI * z / .08)),
    wave: mesh(128, 3, WAVE.length / 32, .02, x => WAVE.deep + WAVE.amplitude * Math.cos(2 * Math.PI * x / WAVE.length)),
    steep: mesh(128, 3, WAVE.length / 32, .02, x => WAVE.deep + 2 * WAVE.amplitude * Math.cos(2 * Math.PI * x / WAVE.length)),
  };
}
/** Puts the films in the scenes that name them. */
export const whole = ({meshes, frames}) => frames.map(frame => ({...frame, scene: {...frame.scene, nodes: frame.scene.nodes.map(node => typeof node.mesh === 'string' ? {...node, mesh: meshes[node.mesh]} : node)}}));

// A bed of stripes under ripples 4 mm deep, a panel that glows orange in the reflection, and the eye close by.
function ripples() {
  const target = [.12, 0, .06], pitch = 50 * RADIANS, far = .22;
  return {name: 'ripples', kind: 'through', width: 120, height: 80, film: 'c-film', scene: {version: '2',
    camera: {kind: 'perspective', position: [target[0] - far * Math.sin(pitch), far * Math.cos(pitch), target[2]], target, fov: 32, near: .01, far: 5}, lights: [dark],
    materials: [glow('light', [.9, .9, .85]), glow('dark', [.1, .15, .3]), glow('panel', [1, .5, .2]), liquid()],
    // Side by side: of two faces that lie closer than a rasteriser can tell, either is seen.
    nodes: [...Array.from({length: 24}, (_, k) => box('a-bed-' + String(k).padStart(2, '0'), [.005 + .01 * k, -.0055, .06], [.01, .01, .12], k % 2 ? 'dark' : 'light')),
      box('b-panel', [.42, .2, .06], [.02, .4, .8], 'panel'), {id: 'c-film', mesh: 'ripples', material: 'liquid'}]}};
}

// A level film 4 mm deep over two plates that meet at x = 0, seen from above by parallel rays: the edge is as wide as the
// facets make it. On the plates one face is crossed; held over them by `gap`, two are, under a ceiling that glows.
const DEEP = 4e-3, LIGHT = [.9, .8, .7], DARK = [.05, .1, .2], HALF = .02;
function rough({name, roughness, incidence, gap = null}) {
  const turn = incidence * RADIANS, far = .3, top = gap === null ? 2e-5 : -gap, [width, height] = [96, 16];
  const scene = {version: '2', camera: {kind: 'orthographic', position: [-far * Math.sin(turn), DEEP + far * Math.cos(turn), 0], target: [0, DEEP, 0], up: [0, 0, 1], near: .01, far: 5, left: -HALF, right: HALF, bottom: -HALF / 6, top: HALF / 6}, lights: [dark],
    materials: [glow('light', LIGHT), glow('dark', DARK), glow('ceiling', gap === null ? [0, 0, 0] : [.6, .4, .3]), liquid({roughness})],
    nodes: [box('a-dark', [0, top - 1e-5 - .005, 0], [.4, .01, .3], 'dark'), box('a-light', [-.1, top - .005, 0], [.2, .01, .3], 'light'), box('b-ceiling', [0, .5, 0], [20, .01, 20], 'ceiling'),
      box('c-film', [0, DEEP / 2, 0], [.24, .01, .12], 'liquid', {scale: [1, DEEP / .01, 1]})]};
  if (gap !== null) return {name, kind: 'rough', width, height, film: 'c-film', scene};
  // The camera's right is the plane's −x, and a pixel covers one over the cosine of the slant.
  const law = roughFace({roughness, incidence, depth: DEEP - top}), columns = Array.from({length: width}, (_, k) => {
    const x = -((k + .5) / width * 2 - 1) * HALF / Math.cos(turn), light = law.before(-x);
    return round([0, 1, 2].map(c => DARK[c] * law.all[c] + (LIGHT[c] - DARK[c]) * light[c]), 1e-6);
  });
  return {name, kind: 'rough', width, height, film: 'c-film', scene, columns};
}

// A lamp over a film whose surface is a wave, and the floor it lights, seen from between the two.
export const WAVE = Object.freeze({deep: 6e-3, amplitude: 5e-4, length: .06});
const SAND = .8;
function gathering({name, mesh = 'wave', amplitude = WAVE.amplitude, high = null, slant = 0}) {
  const [width, height] = [120, 4], turn = slant * RADIANS, up = high ?? 0, floor = high === null ? 2e-5 : 0, eye = high === null ? 4e-3 : high * .6;
  const scene = {version: '2', camera: {kind: 'orthographic', position: [.12, eye, .03], target: [.12, floor - .001, .03], up: [0, 0, 1], near: high === null ? 1e-3 : .001, far: 1, left: -WAVE.length, right: WAVE.length, bottom: -.002, top: .002},
    lights: [{kind: 'directional', direction: [Math.sin(turn), -Math.cos(turn), 0], intensity: Number(Math.PI.toPrecision(12)), castsShadow: true, shadowExtent: 1, shadow: {mapSize: 1024, caustics: true}}],
    materials: [{id: 'sand', baseColor: [SAND, SAND, SAND], roughness: 1, ior: 1}, liquid()],
    nodes: [box('a-sand', [.12, floor - .005, .03], [1, .01, 1], 'sand', {receivesShadow: true}), {id: 'c-film', position: [0, up, 0], mesh, material: 'liquid', castsShadow: true}]};
  const law = gathered({...WAVE, amplitude, high, slant, ...(high === null && {deep: WAVE.deep - floor})});
  const columns = Array.from({length: width}, (_, k) => round(law(.12 - ((k + .5) / width * 2 - 1) * WAVE.length).map(value => SAND * value), 1e-6));
  // An eye in the liquid sees the floor through what is left of it: 3 mm less what the floor is over the bottom.
  return {name, kind: 'gathered', width, height, film: 'c-film', scene, columns, veil: high === null ? round(keeps(LIQUID).map(k => Math.exp(-k * (eye - 1e-3 - floor))), 1e-9) : [1, 1, 1]};
}

// A ball, a block and a rod of glass side by side on a floor, and a lamp 30° off the vertical; or held high under a lamp at 45°, seen
// from straight above, where their light falls beside them, and looked up in a picture of few texels.
function glass(high = false) {
  const matter = {id: 'glass', baseColor: [1, 1, 1], roughness: 0, transmission: 1, ior: 1.5, thickness: 1, attenuationColor: [.55, .85, .95], attenuationDistance: 1};
  const body = (id, x, primitive, more = {}) => ({id, position: high ? [-1.9, 1.2, x] : [x, 0, 0], primitive, material: 'glass', castsShadow: true, ...more});
  const bodies = [body('b-ball', -1.2, {kind: 'sphere', radius: .45}), body('c-block', .05, {kind: 'box', width: .7, height: .7, depth: .7}, {rotation: high ? [20, 25, 35] : [0, 25, 0]}), body('d-rod', 1.25, {kind: 'cylinder', radius: .38, height: .8}, high ? {rotation: [30, 0, 20]} : {})];
  if (high) return {name: 'glass-held', kind: 'fallen', width: 120, height: 120, scene: {version: '2',
    camera: {kind: 'orthographic', position: [.6, 5, 0], target: [.6, 0, 0], up: [0, 0, -1], left: -2, right: 2, bottom: -2, top: 2, near: .1, far: 40},
    lights: [{kind: 'ambient', intensity: .1}, {kind: 'directional', direction: [1, -1, .1], intensity: 1, castsShadow: true, shadowExtent: 4, shadow: {mapSize: 256, caustics: true}}],
    materials: [{id: 'floor', baseColor: [.6, .6, .6], roughness: 1, ior: 1}, matter], nodes: [box('a-floor', [0, -.66, 0], [12, .02, 12], 'floor', {receivesShadow: true}), ...bodies]}};
  return {name: 'glass', kind: 'bodies', width: 160, height: 80, bodies: ['b-ball', 'c-block', 'd-rod'], scene: {version: '2',
    camera: {kind: 'perspective', position: [.4, 1.7, 3.6], target: [.05, -.2, 0], fov: 32, near: .1, far: 40},
    lights: [{kind: 'ambient', intensity: .25}, {kind: 'directional', direction: [.35, -1, -.25], intensity: 2.2, castsShadow: true, shadowExtent: 3, shadow: {mapSize: 2048, caustics: true}}],
    materials: [{id: 'floor', baseColor: [.75, .72, .66], roughness: .9}, {id: 'wood', baseColor: [.55, .3, .16], roughness: .7}, matter],
    nodes: [box('a-floor', [0, -.66, 0], [12, .02, 12], 'floor', {receivesShadow: true}), box('a-wood', [-.55, -.5, -.9], [.3, .3, .3], 'wood', {receivesShadow: true, castsShadow: true}),
      ...bodies]}};
}

export function liquidLight() {
  return {colourUnit: COLOUR_UNIT, liquid: LIQUID, meshes: films(), frames: [
    ripples(),
    rough({name: 'rough-rests-0', roughness: .5, incidence: 0}), rough({name: 'rough-rests-50', roughness: .5, incidence: 50}), rough({name: 'finer-rests-50', roughness: .3, incidence: 50}),
    rough({name: 'rough-over-0', roughness: .5, incidence: 0, gap: 6e-3}), rough({name: 'rough-over-50', roughness: .5, incidence: 50, gap: 6e-3}),
    gathering({name: 'gathered-near', high: .1}), gathering({name: 'gathered-far', high: .3}), gathering({name: 'gathered-slant', high: .1, slant: 25}),
    gathering({name: 'gathered-past', mesh: 'steep', amplitude: 2 * WAVE.amplitude, high: .3}), gathering({name: 'gathered-under'}),
    glass(), glass(true),
  ]};
}
