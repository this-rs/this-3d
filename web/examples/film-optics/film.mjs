// The optical reference of the film: the thickness the tray recipe simulated,
// handed to the renderers as a closed volume, seen at three incidences over a
// bed that glows and under a ceiling that glows another colour. Each probe has
// a closed form: what the ceiling sends back plus what the bed sends through.
//
// The field is the flooded, weightless tray of the recipe after 45 s: the film
// is 2 mm deep everywhere but over the coupon, which drank exactly 1 mm.
import {filmMaterial, filmSceneNode, filmTransmission} from '../../presentation/film-scene.js';
import {TRAY, trayRecipe} from '../../support/tray-recipe.mjs';

export const WIDTH = 96, HEIGHT = 48, DEPTH_UNIT = 1e-6, COLOUR_UNIT = 1e-5;
export const LIQUID = Object.freeze({ior: 1.333, attenuationColor: Object.freeze([.25, .55, .9]), attenuationDistance: 2e-3});
export const BED = Object.freeze([1, 1, 1]), CEILING = Object.freeze([1.8, 1, .4]);
export const INCIDENCES = Object.freeze([0, 50, 75]);
const TARGET = [.3, 0, .15], DISTANCE = .3, HALF = [.2, .1];
/** Plane-frame points a probe looks at: over the coupon, upstream of it and downstream. */
export const PROBES = Object.freeze([{name: 'coupon', x: .3, z: .15}, {name: 'upstream', x: .15, z: .15}, {name: 'downstream', x: .45, z: .15}]);

// The plane's frame to the world: a turn of −slope about z, as the film node is turned.
const cosine = Math.cos(TRAY.slope), sine = Math.sin(TRAY.slope);
const world = ([x, y, z]) => [x * cosine + y * sine, -x * sine + y * cosine, z];

/** The simulated field: grid, thickness of every cell, and the tick it was read at. */
export function simulatedFilm() {
  const recipe = trayRecipe({gravity: 0, inflow: 0, thickness: 2e-3});
  for (let window = 0; window < 450; window++) recipe.port.advance(window);
  const film = recipe.port.side('film');
  return {nx: recipe.nx, ny: recipe.ny, dx: TRAY.length / recipe.nx, dy: TRAY.width / recipe.ny, thickness: film.thickness, tick: film.tick};
}

function camera(degrees) {
  const angle = degrees * Math.PI / 180, forward = [Math.sin(angle), -Math.cos(angle), 0];
  const eye = TARGET.map((value, k) => value - DISTANCE * forward[k]);
  // Seen from the eye: right is forward × up, with the plane's across axis for up.
  return {forward, eye, right: [-Math.cos(angle), -Math.sin(angle), 0], up: [0, 0, 1],
    document: {kind: 'orthographic', position: world(eye), target: world(TARGET), up: [0, 0, 1], near: .01, far: 5,
      left: -HALF[0], right: HALF[0], bottom: -HALF[1], top: HALF[1]}};
}

/** Scenes, one per incidence, and for each probe the pixel that sees it, its depth and its closed-form colour. */
export function filmReference() {
  const field = simulatedFilm(), built = filmSceneNode(field, {id: 'c-film', slope: TRAY.slope, material: 'liquid'});
  const turn = [0, 0, -TRAY.slope * 180 / Math.PI];
  const nodes = [
    {id: 'a-bed', position: world([.3, -.0065, .15]), rotation: turn, primitive: {kind: 'box', width: .7, height: .01, depth: .4}, material: 'bed'},
    {id: 'b-ceiling', position: world([.3, .45, .15]), rotation: turn, primitive: {kind: 'box', width: 12, height: .01, depth: 12}, material: 'ceiling'},
    built.node];
  const materials = [
    {id: 'bed', baseColor: [0, 0, 0], roughness: 1, emissive: [...BED]},
    {id: 'ceiling', baseColor: [0, 0, 0], roughness: 1, emissive: [.9, .5, .2], emissiveIntensity: 2},
    filmMaterial({id: 'liquid', ...LIQUID, attenuationColor: [...LIQUID.attenuationColor], thickness: 1.5e-3})];
  const thicknessAt = ({x, z}) => field.thickness[Math.floor(z / field.dy) * field.nx + Math.floor(x / field.dx)];
  const frames = INCIDENCES.map(degrees => {
    const view = camera(degrees), cosIncidence = Math.cos(degrees * Math.PI / 180);
    const probes = PROBES.map(probe => {
      const thickness = thicknessAt(probe), point = [probe.x, thickness, probe.z], from = point.map((value, k) => value - view.eye[k]);
      const dot = axis => from[0] * axis[0] + from[1] * axis[1] + from[2] * axis[2];
      const optics = filmTransmission({thickness, cosIncidence, ...LIQUID});
      const pixel = [Math.round((dot(view.right) + HALF[0]) / (2 * HALF[0]) * WIDTH - .5), Math.round((HALF[1] - dot(view.up)) / (2 * HALF[1]) * HEIGHT - .5)];
      // Where the ray through the centre of that pixel meets a film of this thickness: it leaves the eye plane
      // at `along` on the right axis, which is lower by along × sin(incidence).
      const along = ((pixel[0] + .5) / WIDTH * 2 - 1) * HALF[0];
      return {name: probe.name, thickness, pixel,
        depth: (view.eye[1] - thickness - along * Math.sin(degrees * Math.PI / 180)) / cosIncidence,
        colour: [0, 1, 2].map(k => optics.reflected[k] * CEILING[k] + optics.transmitted[k] * BED[k])};
    });
    return {name: 'film-' + degrees, incidence: degrees, probes,
      scene: {version: '2', camera: view.document, lights: [{kind: 'ambient', intensity: 0}], materials, nodes}};
  });
  return {tick: built.tick, quads: built.quads, field: {...field, thickness: Array.from(field.thickness)}, liquid: LIQUID, bed: BED, ceiling: CEILING, frames};
}
