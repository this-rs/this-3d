import {deepEqual, equal, ok} from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {buildSceneV2} from '@this-rs/3d/scene-v2';
import {pickSceneObject} from '../src/three.js';
import {compareSurfaces, DEPTH_UNIT, fixture, frames, HEIGHT, nodeOrder, serialize, threeSurfaces, WIDTH}
  from '../examples/render-contract/reference.mjs';

const path = new URL('../../crates/optics/tests/fixtures/perspective-motion.json', import.meta.url);
const stored = JSON.parse(readFileSync(path, 'utf8'));
const bands = nodeOrder(stored.frames[0].scene).map(id => stored.bands[id]);
const decode = frame => ({ids: frame.ids.flatMap(row => [...row].map(Number)), depth: frame.depth.flat().map(z => z * DEPTH_UNIT)});
const agrees = report => report.offEdge === 0 && report.mismatched <= stored.silhouettePixels && report.depthFailures === 0;
// Half a stored unit of rounding on top of the declared band.
const padded = bands.map(band => band + DEPTH_UNIT / 2 + 1e-9);

// An independent pinhole: nothing from Three, nothing from the tracer.
const sub = (a, b) => a.map((v, i) => v - b[i]), dot = (a, b) => a.reduce((sum, v, i) => sum + v * b[i], 0);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = v => v.map(x => x / Math.hypot(...v));
function pinhole(camera, width, height) {
  const forward = unit(sub(camera.target, camera.position)), right = unit(cross(forward, camera.up ?? [0, 1, 0]));
  const up = cross(right, forward), focal = height / 2 / Math.tan(camera.fov * Math.PI / 360);
  return {forward, focal,
    ray(x, y) {
      const px = x + .5 - width / 2, py = height / 2 - (y + .5);
      return unit(forward.map((f, i) => f * focal + right[i] * px + up[i] * py));
    },
    project(point) {
      const d = sub(point, camera.position), z = dot(d, forward);
      return [width / 2 + focal * dot(d, right) / z, height / 2 - focal * dot(d, up) / z, z];
    }};
}
// Camera-forward depth of the first intersection with a sphere, or 0.
function sphereDepth(view, origin, direction, centre, radius) {
  const oc = sub(centre, origin), b = dot(oc, direction), h = b * b - dot(oc, oc) + radius * radius;
  return h < 0 ? 0 : (b - Math.sqrt(h)) * dot(direction, view.forward);
}

test('the stored reference is what the current Three scene gives', () => {
  // Scenes, bands and IDs must be identical; a depth may sit one stored unit
  // (10 µm) away, so that a last-bit difference between JavaScript engines
  // rounding the other way does not make the file look stale.
  const {frames: current, ...head} = JSON.parse(serialize(fixture())), {frames: kept, ...keptHead} = stored;
  const hint = 'run node web/examples/render-contract/generate.mjs';
  deepEqual(keptHead, head, hint);
  deepEqual(kept.map(({name, scene, ids}) => ({name, scene, ids})), current.map(({name, scene, ids}) => ({name, scene, ids})), hint);
  kept.forEach((frame, k) => frame.depth.flat().forEach((z, i) =>
    ok(Math.abs(z - current[k].depth.flat()[i]) <= 1, hint + ': ' + frame.name + ' pixel ' + i)));
  deepEqual(stored.frames.map(frame => frame.name), ['frame-0', 'frame-1', 'frame-2', 'frame-3', 'clip']);
  deepEqual([stored.width, stored.height], [WIDTH, HEIGHT]);
  // The frames really differ: the mesh, the ball and the camera all move.
  for (let k = 1; k < 4; k++) {
    const before = decode(stored.frames[k - 1]).ids, after = decode(stored.frames[k]).ids;
    ok(before.filter((id, i) => id !== after[i]).length > 100);
  }
  // Occlusion in motion: the ball hides part of the mesh in three frames out of four.
  deepEqual(stored.frames.map(frame => frame.ids.some(row => /23|32/.test(row))), [false, true, true, true, false]);
  // Clip planes across the axis: the ball and the prism are gone, the whole wall stays.
  const clip = decode(stored.frames[4]), open = decode(stored.frames[0]);
  ok(open.ids.includes(2) && open.ids.includes(3));
  deepEqual(clip.ids, open.ids.map(id => id ? 1 : 0), 'the wall shows where the ball and the prism were');
  ok(stored.frames[4].depth.flat().every(z => z === 0 || z === 890_000));
});

test('closed-form anchors: depth along the axis, pinhole positions and an exact sphere', t => {
  const [{scene}] = stored.frames, {ids, depth} = decode(stored.frames[0]);
  const view = pinhole(scene.camera, WIDTH, HEIGHT);
  deepEqual(view.forward.map(v => v + 0), [0, 0, -1]);
  // Wall face at z = -2.9, prism face at z = 0.32, camera at z = 6.
  // Stored in hundredths of a millimetre: the values are exact integers.
  const units = stored.frames[0].depth.flat();
  ids.forEach((id, i) => {
    if (id === 1) equal(units[i], 890_000);
    if (id === 2) equal(units[i], 568_000);
    if (id === 0) equal(units[i], 0);
  });
  ok(Math.abs(depth[0]) === 0);
  // The wall spans x = ±4.5 m: its first and last pixel centres on a row follow f·x/z.
  const row = [...stored.frames[0].ids[8]], [left] = view.project([-4.5, 1, -2.9]), [right] = view.project([4.5, 1, -2.9]);
  equal(row.indexOf('1'), Math.ceil(left - .5));
  equal(row.lastIndexOf('1'), Math.floor(right - .5));
  // In every frame the prism's own origin projects onto a prism pixel, or onto the ball hiding it.
  for (const frame of stored.frames.slice(0, 4)) {
    const camera = pinhole(frame.scene.camera, WIDTH, HEIGHT), mesh = frame.scene.nodes[1];
    // The origin of the L is its inner corner region; a point just inside the solid arm is used.
    const [x, y] = camera.project(mesh.position);
    const seen = Number(frame.ids[Math.floor(y)][Math.floor(x)]);
    ok(seen === 2 || seen === 3, frame.name + ' sees ' + seen + ' at the prism origin');
  }
  // The ball against an exact sphere, pixel by pixel, at both quality levels.
  let worst = {default: 0, high: 0}, limb = 0;
  for (const frame of stored.frames.slice(0, 4)) {
    const camera = pinhole(frame.scene.camera, WIDTH, HEIGHT), ball = frame.scene.nodes[2];
    const levels = {default: decode(frame), high: threeSurfaces(frame.scene, WIDTH, HEIGHT, {quality: 'high'})};
    for (const [level, surfaces] of Object.entries(levels)) surfaces.ids.forEach((id, i) => {
      const exact = sphereDepth(camera, frame.scene.camera.position, camera.ray(i % WIDTH, Math.floor(i / WIDTH)),
        ball.position, ball.primitive.radius);
      if (id === 3 && exact) worst[level] = Math.max(worst[level], Math.abs(surfaces.depth[i] - exact));
      // A pixel the polyhedron misses but the sphere covers lies on the limb.
      if (level === 'default' && id !== 3 && exact && exact < (surfaces.depth[i] || Infinity)) limb++;
    });
  }
  t.diagnostic(`ball against an exact sphere: ${(worst.default * 1e3).toFixed(1)} mm at default quality, ` +
    `${(worst.high * 1e3).toFixed(1)} mm at high quality, ${limb} limb pixels missed over 4 frames`);
  // The band declared for the ball is the polyhedron, and a finer one shrinks it.
  ok(worst.default > 5e-3 && worst.default <= stored.bands['c-ball'], 'default ' + worst.default);
  ok(worst.high < 5e-3 && worst.high < worst.default / 5, 'high ' + worst.high);
  ok(limb <= 4 * stored.silhouettePixels, 'limb pixels ' + limb);
});

test('picking through the package agrees with the reference at every pixel of every frame', () => {
  const rect = {left: 0, top: 0, width: WIDTH, height: HEIGHT};
  let picks = 0;
  for (const frame of stored.frames) {
    const built = buildSceneV2(frame.scene), order = nodeOrder(frame.scene), {ids} = decode(frame);
    try {
      built.camera.aspect = WIDTH / HEIGHT;
      built.camera.updateProjectionMatrix();
      built.scene.updateMatrixWorld(true);
      built.camera.updateMatrixWorld(true);
      ids.forEach((id, i) => {
        const picked = pickSceneObject(built.camera, built.objects, {clientX: i % WIDTH + .5, clientY: Math.floor(i / WIDTH) + .5, rect});
        equal(picked?.id ?? null, id ? order[id - 1] : null, frame.name + ' pixel ' + i);
        picks++;
      });
    } finally { built.dispose(); }
  }
  equal(picks, 5 * WIDTH * HEIGHT);
});

test('the comparison separates silhouette from depth and detects a broken camera', () => {
  const frame = stored.frames[1], reference = decode(frame);
  const check = mutate => compareSurfaces(reference, threeSurfaces(frame.scene, WIDTH, HEIGHT, mutate), WIDTH, HEIGHT, padded);
  const clean = check({});
  deepEqual([clean.mismatched, clean.offEdge, clean.depthFailures], [0, 0, 0]);
  // The viewport shape forgotten: the picture is squeezed.
  const square = check({aspect: 1});
  ok(square.offEdge > 50 && !agrees(square), JSON.stringify(square));
  // Distance along the ray instead of along the axis: same silhouette, wrong depth.
  const along = check({rayDistance: true});
  deepEqual([along.mismatched, along.offEdge], [0, 0]);
  ok(along.depthFailures > 500 && !agrees(along), JSON.stringify(along));
  // Scene changes of a tenth of a degree or a millimetre are outside the bands.
  const changed = edit => {
    const scene = structuredClone(frame.scene);
    edit(scene);
    return compareSurfaces(reference, threeSurfaces(scene), WIDTH, HEIGHT, padded);
  };
  for (const [name, edit] of Object.entries({
    'field of view +0.1 degree': scene => { scene.camera.fov = 50.1; },
    'up vector reversed': scene => { scene.camera.up = [0, -1, 0]; },
    'camera 2 mm to the side': scene => { scene.camera.position[0] += .002; },
    'mesh 1 mm nearer': scene => { scene.nodes[1].position[2] += .001; },
    'mesh turned 0.2 degree': scene => { scene.nodes[1].rotation[1] += .2; },
  })) ok(!agrees(changed(edit)), name);
  // A one-pixel disagreement on an edge is silhouette; the same in a flat area is not.
  const edge = structuredClone(reference), flat = structuredClone(reference);
  const boundary = reference.ids.findIndex((id, i) => i % WIDTH && id !== reference.ids[i - 1]);
  edge.ids[boundary] = reference.ids[boundary - 1];
  const interior = reference.ids.findIndex((id, i) => id === 1 && [-1, 1, -WIDTH, WIDTH, -WIDTH - 1, -WIDTH + 1, WIDTH - 1, WIDTH + 1]
    .every(step => reference.ids[i + step] === 1));
  flat.ids[interior] = 0;
  deepEqual([compareSurfaces(reference, edge, WIDTH, HEIGHT, padded).offEdge, compareSurfaces(reference, flat, WIDTH, HEIGHT, padded).offEdge], [0, 1]);
  equal(frames().length, 5);
});
