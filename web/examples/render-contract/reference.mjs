// Reference first surfaces for the perspective render contract: which node
// each pixel centre sees and how far along the camera axis, computed on the
// CPU from the scene Three is given (Raycaster through the built camera).
// No WebGL, no colour. crates/optics/tests/perspective_motion.rs compares the
// Rust tracer with the file this module writes.
import {Raycaster, Vector2, Vector3} from 'three';
import {buildSceneV2} from '../../src/scene-v2.js';

export const WIDTH = 48, HEIGHT = 32;
/** Depth is stored in hundredths of a millimetre. */
export const DEPTH_UNIT = 1e-5;

// A closed, non-convex L prism: 12 vertices, 20 outward counter-clockwise triangles.
function prism() {
  const outline = [[0, 0], [1, 0], [1, .5], [.5, .5], [.5, 1], [0, 1]], half = .2, n = outline.length;
  const positions = [], indices = [];
  for (const z of [half, -half]) for (const [x, y] of outline) positions.push(x - .5, y - .5, z);
  for (let i = 1; i + 1 < n; i++) indices.push(0, i, i + 1, n, n + i + 1, n + i);
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    indices.push(i, n + i, n + j, i, n + j, j);
  }
  // Signed volume: positive when every face is counter-clockwise seen from outside.
  let volume = 0;
  for (let i = 0; i < indices.length; i += 3) {
    const [a, b, c] = [0, 1, 2].map(k => positions.slice(3 * indices[i + k], 3 * indices[i + k] + 3));
    volume += a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
  }
  if (Math.abs(volume / 6 - .75 * .4) > 1e-12) throw new Error('prism is not closed and outward: ' + volume / 6);
  return {positions, indices};
}

/**
 * Four frames of one scene. The mesh turns and moves, the ball crosses in
 * front of it, the camera leaves the axis. Frame 0 looks straight down -Z at
 * a wall whose face is exactly 8.9 m ahead.
 *
 * A fifth frame repeats frame 0 between two clip planes that only mean the
 * same thing on both sides if they are planes across the camera axis. The
 * ball (at most 5.25 m ahead) and the front face of the prism (5.68 m ahead)
 * are nearer than `near` = 5.75 m, although the outer part of that face is
 * more than 5.75 m away along its ray; the prism's back faces are not drawn.
 * The wall (8.9 m ahead) is nearer than `far` = 9.2 m, although its corners
 * are 10.5 m away along their rays. Only the wall is left.
 */
export function frames() {
  const list = motion();
  const clip = structuredClone(list[0].scene);
  Object.assign(clip.camera, {near: 5.75, far: 9.2});
  return [...list, {name: 'clip', scene: clip}];
}
function motion() {
  const mesh = prism();
  return [0, 1, 2, 3].map(k => ({name: 'frame-' + k, scene: {version: '2',
    camera: {kind: 'perspective', fov: 50, near: .1, far: 60,
      position: [1.4 * k, 1 + .5 * k, 6 - .4 * k], target: [.25 * k, 1, 0]},
    lights: [{kind: 'ambient'}],
    nodes: [
      {id: 'a-wall', position: [0, 1.5, -3], primitive: {kind: 'box', width: 9, height: 5, depth: .2}},
      {id: 'b-mesh', position: [-.9 + .5 * k, 1 + .15 * k, .4 * k], rotation: [12 * k, 35 * k, -20 * k], scale: 1.6, mesh},
      {id: 'c-ball', position: [1.7 - .8 * k, .9, 1.2], primitive: {kind: 'sphere', radius: .45}},
    ]}}));
}

/** The tracer numbers visible nodes from 1 in lexical order of their IDs. */
export const nodeOrder = scene => scene.nodes.map(node => node.id).sort();

/**
 * IDs (0 for background) and camera-forward depth in metres at every pixel
 * centre, row-major from the top left. `mutate` lets a test break the camera
 * on purpose (`aspect`, `rayDistance`) or ask for another `quality`.
 */
export function threeSurfaces(scene, width = WIDTH, height = HEIGHT, mutate = {}) {
  const built = buildSceneV2(scene, {quality: mutate.quality});
  try {
    const {camera} = built, order = nodeOrder(scene);
    camera.aspect = mutate.aspect ?? width / height;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);
    built.scene.updateMatrixWorld(true);
    const forward = camera.getWorldDirection(new Vector3());
    const roots = [...built.objects.values()], caster = new Raycaster(), ids = [], depth = [];
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      caster.setFromCamera(new Vector2((x + .5) / width * 2 - 1, 1 - (y + .5) / height * 2), camera);
      let id = 0, z = 0;
      for (const hit of caster.intersectObjects(roots, true)) {
        const along = mutate.rayDistance ? hit.distance : hit.distance * caster.ray.direction.dot(forward);
        if (along < camera.near || along > camera.far) continue;
        let object = hit.object;
        while (object && !built.objects.has(object.name)) object = object.parent;
        id = order.indexOf(object.name) + 1;
        z = along;
        break;
      }
      ids.push(id);
      depth.push(z);
    }
    return {ids, depth};
  } finally { built.dispose(); }
}

/**
 * Silhouette and depth are judged separately. A pixel whose ID differs must
 * touch an ID boundary of the reference; where the IDs agree the depths must
 * be within the band declared for that node.
 */
export function compareSurfaces(reference, candidate, width, height, bands) {
  const report = {mismatched: 0, offEdge: 0, worstDepth: bands.map(() => 0), depthFailures: 0};
  for (let i = 0; i < width * height; i++) {
    const id = reference.ids[i];
    if (candidate.ids[i] !== id) {
      report.mismatched++;
      const x = i % width, y = (i - x) / width;
      let edge = false;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const u = x + dx, v = y + dy;
        if (u >= 0 && u < width && v >= 0 && v < height && reference.ids[v * width + u] !== id) edge = true;
      }
      if (!edge) report.offEdge++;
    } else if (id) {
      const error = Math.abs(candidate.depth[i] - reference.depth[i]);
      report.worstDepth[id - 1] = Math.max(report.worstDepth[id - 1], error);
      if (error > bands[id - 1]) report.depthFailures++;
    }
  }
  return report;
}

/** The shared fixture: scenes, declared bands and the quantized Three surfaces. */
export function fixture() {
  return {
    about: 'Generated by web/examples/render-contract/generate.mjs from the Three scene; do not edit by hand.',
    width: WIDTH, height: HEIGHT, depthUnit: DEPTH_UNIT,
    // Flat faces agree to the stored precision. At default quality Three
    // draws the ball as a 24 x 16 polyhedron and the tracer as a sphere: near
    // the limb the two surfaces are up to 3.3 cm apart along the view axis.
    bands: {'a-wall': 2e-5, 'b-mesh': 2e-5, 'c-ball': 4e-2},
    // Pixels per frame that may differ in ID, all of them on a reference edge.
    silhouettePixels: 2,
    frames: frames().map(({name, scene}) => {
      const {ids, depth} = threeSurfaces(scene);
      const rows = Array.from({length: HEIGHT}, (_, y) => y * WIDTH);
      return {name, scene,
        ids: rows.map(start => ids.slice(start, start + WIDTH).join('')),
        depth: rows.map(start => depth.slice(start, start + WIDTH).map(z => Math.round(z / DEPTH_UNIT)))};
    }),
  };
}
/** One row per line, so a regenerated fixture gives a readable diff. */
export function serialize(data) {
  const {frames: list, ...head} = data;
  const frame = ({name, scene, ids, depth}) => '  {"name":' + JSON.stringify(name) + ',\n   "scene":' + JSON.stringify(scene) +
    ',\n   "ids":[\n' + ids.map(row => '    ' + JSON.stringify(row)).join(',\n') +
    '],\n   "depth":[\n' + depth.map(row => '    ' + JSON.stringify(row)).join(',\n') + ']}';
  return '{' + Object.entries(head).map(([key, value]) => JSON.stringify(key) + ':' + JSON.stringify(value)).join(',\n ') +
    ',\n "frames":[\n' + list.map(frame).join(',\n') + ']}\n';
}
