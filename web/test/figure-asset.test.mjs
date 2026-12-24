// A figure that moves, whose surface is edited: what its points carry follows, held to a tube whose skin is a formula, and to the
// file itself wherever nothing moved. The editor is the real one: `MESH_EDIT` names its binary, or its WebAssembly was built.
import {deepEqual, equal, ok, throws} from 'node:assert/strict';
import {createHash} from 'node:crypto';
import test from 'node:test';
import {Quaternion, Vector3} from 'three';
import {ASSET_LIMITS, POSITION_MORPH_PROFILE, createAssetCatalog, inspectLocalGlb} from '@this-rs/3d/assets';
import {createAssetAnimator} from '@this-rs/3d/asset-animation';
import {cookFigureGlb, openFigure} from '@this-rs/3d/figure-asset';
import {applyStackRequest} from '@this-rs/3d/mesh-authoring';
import {resolveRigPose, samplePoseClip} from '@this-rs/3d/pose-graph';
import {createSculpt} from '@this-rs/3d/sculpt';
import {numbersOf, readGlb, writeGlb} from '../authoring/glb-file.js';
import {loadAssetGlb} from '@this-rs/3d/assets/three';
import {BLEND, CLIPS, HALF, MOST, RADIUS, RIG, WEIGHT_CURVE, bendAt, moved, tubeOf, weight} from '../support/bent-tube.mjs';
import {openEditor, readAnswer} from '../support/mesh-editor.mjs';
import {leafAsset} from './fixtures/rig-glb.mjs';

const {edit} = await openEditor(), sha = bytes => createHash('sha256').update(bytes).digest('hex');
const document = ({mesh, creases}) => ({...mesh, sharp_edges: creases.map(([a, b]) => [a, b, 255])});
const ask = async (ops, body) => { const {mesh, journal} = readAnswer(await edit(applyStackRequest(ops, {mesh: document(body)}))); return {mesh, journal}; };
const tube = (rows, more) => cookFigureGlb({mesh: tubeOf(rows, 16, more)}, {rig: RIG, clips: CLIPS, name: 'tube'}).bytes;
const far = (a, b) => Math.hypot(...a.map((x, k) => x - b[k]));

/** What a file says of each vertex, read by hand. */
function verticesOf(bytes) {
  const {json, binary} = readGlb(bytes, message => { throw new Error(message); }), all = [];
  const numbers = index => { const accessor = json.accessors[index], {byteOffset = 0, byteLength, byteStride: stride} = json.bufferViews[accessor.bufferView], size = {SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4}[accessor.type], list = numbersOf(accessor, {data: binary.subarray(byteOffset, byteOffset + byteLength), stride}, message => { throw new Error(message); }); return Array.from({length: accessor.count}, (_, k) => Array.from(list.subarray(size * k, size * k + size))); };
  for (const [m, mesh] of json.meshes.entries()) for (const [slot, {attributes, targets = []}] of mesh.primitives.entries()) {
    const read = Object.fromEntries(Object.entries(attributes).map(([name, index]) => [name, numbers(index)])), shapes = targets.map(({POSITION}) => numbers(POSITION));
    read.POSITION.forEach((position, k) => all.push({mesh: m, slot, position, normal: read.NORMAL?.[k], uv: read.TEXCOORD_0?.[k], joints: read.JOINTS_0?.[k], weights: read.WEIGHTS_0?.[k], shapes: shapes.map(shape => shape[k])}));
  }
  return all;
}
/** Where the tube has them at a pose, from what the file says of each. */
const placed = ({position, joints, weights, shapes}, {angle, swollen}) => {
  const p = position.map((x, k) => x + swollen * (shapes[0]?.[k] ?? 0)), [cos, sin] = [Math.cos(angle), Math.sin(angle)], each = [p, [cos * p[0] - sin * p[1], sin * p[0] + cos * p[1], p[2]]];
  return [0, 1, 2].map(k => joints.reduce((sum, joint, i) => sum + weights[i] * each[joint][k], 0));
};
const POSES = [{angle: MOST, swollen: 0}, {angle: -MOST, swollen: 1}, {angle: MOST / 2, swollen: .5}];
const catalogueOf = (id, bytes) => createAssetCatalog([{id, bytes, sha256: sha(bytes), license: 'CC0-1.0', provenance: 'figure-asset.test.mjs'}], {}, POSITION_MORPH_PROFILE);

test('a figure that is opened and closed is the same file, and its clip is the one it was made of', async () => {
  const bytes = tube(12), figure = openFigure(bytes), [body] = figure.bodies;
  deepEqual([figure.joints, figure.clips, figure.bodies.length, body.name, body.bones, body.shapes, body.parts, body.flat], [['base', 'tip'], ['bend'], 1, 'tube', ['base', 'tip'], ['swell'], [0, 1], 0]);
  // One surface again: the seam of the texture and the change of material are of corners and faces, not of points.
  deepEqual([body.mesh.positions.length, body.mesh.faces.length, body.creases.length], [13 * 16, 12 * 32, 0]);
  ok(verticesOf(bytes).length > body.mesh.positions.length + 20);
  equal(sha(figure.with({tube: body}).bytes), sha(bytes));
  equal(sha(figure.with({}).bytes), sha(bytes), 'and one that is given nothing');
  // Its bones, by the page that shows it and by the pose graph that they were written for: the same places at each tick.
  const {scene, animations} = await loadAssetGlb(await catalogueOf('tube', bytes), 'tube'), animator = createAssetAnimator(scene, animations, {approvedNames: ['bend']}), tip = scene.getObjectByName('tip'), skin = [];
  scene.traverse(node => { if (node.isSkinnedMesh) skin.push(node); });
  animator.play('bend', {atTick: 0, loop: true});
  for (let tick = 0; tick <= 60; tick += 5) {
    animator.sample(tick); scene.updateMatrixWorld(true);
    const {pose} = CLIPS.bend.keys[tick], {rotation, position} = resolveRigPose(RIG, pose).tip, {angle, swollen} = bendAt(tick);
    ok(far(tip.getWorldPosition(new Vector3()).toArray(), position) < 1e-7 && tip.quaternion.angleTo(new Quaternion(...rotation)) < 1e-6, 'tick ' + tick);
    for (const mesh of skin) for (let k = 0; k < mesh.geometry.attributes.position.count; k += 7) {
      const seen = mesh.getVertexPosition(k, new Vector3()).toArray(), rest = Array.from(mesh.geometry.attributes.position.array.subarray(3 * k, 3 * k + 3));
      ok(far(seen, moved(rest, {angle, swollen})) < 1e-6, `tick ${tick}: ${seen}`);
    }
  }
});

test('a clip lasts as long as it is said to, with its last pose held, and has a key wherever it was given one', async () => {
  const wait = {length: 60, loop: true, keys: CLIPS.bend.keys.slice(0, 16)}, {bytes} = cookFigureGlb({mesh: tubeOf(4)}, {rig: RIG, clips: {wait}, name: 'tube'});
  const {scene, animations} = await loadAssetGlb(await catalogueOf('tube', bytes), 'tube'), animator = createAssetAnimator(scene, animations, {approvedNames: ['wait']}), tip = scene.getObjectByName('tip');
  equal(animations[0].duration, 1); animator.play('wait', {atTick: 0, loop: true});
  for (const tick of [0, 7, 15, 16, 40, 59, 60, 67]) { animator.sample(tick); ok(tip.quaternion.angleTo(new Quaternion(...samplePoseClip(RIG, wait, tick).pose.tip.rotation)) < 1e-6, 'tick ' + tick); }
});

test('a figure of as many triangles as an asset may have is made, taken apart and put together', () => {
  const {bytes, report} = cookFigureGlb({mesh: tubeOf(500, 160)}, {rig: RIG, clips: CLIPS, name: 'tube'}), figure = openFigure(bytes);
  deepEqual([report.triangles, figure.bodies[0].mesh.positions.length], [ASSET_LIMITS.triangles, 501 * 160]);
  equal(sha(figure.with({tube: figure.bodies[0]}).bytes), sha(bytes));
});

test('a surface that is cut finer goes where the formula of its skin has it, four times nearer for rows twice as close', async () => {
  // What each cut may be wrong by: a curve is off by a sixth of its bend at the most, where both bones are the furthest apart.
  const apart = 2 * Math.sin(MOST / 2) * Math.hypot(BLEND, RADIUS), errors = [];
  for (const rows of [12, 24, 48]) {
    const figure = openFigure(tube(rows)), [body] = figure.bodies, {mesh} = await ask([{op: 'subdivide', scheme: 'loop', levels: 2}], body), {bytes, report} = figure.with({tube: mesh}), limit = (2 * HALF / rows) ** 2 / 6 * WEIGHT_CURVE * apart * 1.3;
    let worst = 0;
    for (const vertex of verticesOf(bytes)) for (const pose of POSES) worst = Math.max(worst, far(placed(vertex, pose), moved(vertex.position, pose)));
    deepEqual([mesh.faces.length, report.triangles], [512 * rows, 512 * rows]);
    ok(worst < limit, `${rows} rows: ${worst} m, ${limit} allowed`);
    errors.push(worst);
  }
  ok(errors[0] / errors[1] > 3 && errors[1] / errors[2] > 3.2, errors.join(' '));
  // Where what a bone weighs is as straight as a ruler, there is nothing to be wrong by.
  const straight = y => .5 + y, figure = openFigure(tube(12, {weigh: straight})), {mesh} = await ask([{op: 'subdivide', scheme: 'loop', levels: 2}], figure.bodies[0]);
  for (const {position: [, y], joints, weights} of verticesOf(figure.with({tube: mesh}).bytes)) ok(Math.abs(weights[joints.indexOf(1)] - straight(y)) < 1e-7);
});

test('a stroke moves the points that it touches and what they carry goes with them; the others are what they were, to the bit', async () => {
  const bytes = tube(24), figure = openFigure(bytes), [body] = figure.bodies, stroke = {op: 'sculpt', brush: 'inflate', center: [RADIUS, .05, 0], radius: .09, strength: .03};
  const {mesh} = await ask([stroke], body), after = verticesOf(figure.with({tube: mesh}).bytes), before = verticesOf(bytes), told = vertex => JSON.stringify(vertex), known = new Set(before.map(told));
  equal(after.length, before.length);
  let moved = 0, turned = 0;
  after.forEach((vertex, k) => {
    // The same vertex of the same file, wherever it stands now: its bones, its shape and its place on the picture are the same.
    deepEqual([vertex.slot, vertex.uv, vertex.joints, vertex.weights, vertex.shapes], [before[k].slot, before[k].uv, before[k].joints, before[k].weights, before[k].shapes]);
    if (far(vertex.position, stroke.center) > stroke.radius + .02 + .06) { ok(known.has(told(vertex)), told(vertex)); return; }
    if (far(vertex.position, before[k].position) > 0) moved++; else if (far(vertex.normal, before[k].normal) > 0) turned++;
  });
  ok(moved > 15 && turned > 15, `${moved} moved, ${turned} beside them`);
  // Made at two levels at once, by the sculptor that has the figure's own cook, and taken back.
  const sculpt = await createSculpt(body, {edit, levels: [0, 1], cook: made => figure.with({tube: made}).bytes}), cooked = async () => Promise.all([0, 1].map(async level => (await sculpt.cook(level))[0].sha256)), first = await cooked();
  equal(first[0], sha(bytes));
  await sculpt.stroke(stroke);
  equal((await cooked())[0], sha(figure.with({tube: mesh}).bytes));
  await sculpt.undo();
  deepEqual(await cooked(), first);
});

test('cut by its middles, a surface is the same one: old points as they were, new ones the mean of the two that they are between', async () => {
  const bytes = tube(12), figure = openFigure(bytes), [body] = figure.bodies, {mesh} = await ask([{op: 'subdivide', scheme: 'midpoint'}], body), cut = figure.with({tube: mesh}), after = verticesOf(cut.bytes);
  equal(cut.report.weightLeftOut, 0);
  const place = ({slot, position, uv}) => [slot, position, uv].join('/'), old = new Map(verticesOf(bytes).map(vertex => [place(vertex), vertex])), told = ({joints, weights}) => { const all = [0, 0]; joints.forEach((joint, k) => { all[joint] += weights[k]; }); return all; };
  let kept = 0;
  for (const vertex of after) if (old.has(place(vertex))) { kept++; const was = old.get(place(vertex)); deepEqual([told(vertex), vertex.shapes], [told(was), was.shapes]); }
  equal(kept, old.size, 'all of them are there');
  // Along the tube, a new point stands between two rows.
  const h = 2 * HALF / 12, rows = Array.from({length: 13}, (_, r) => weight(-HALF + r * h));
  for (const vertex of after) { const r = (vertex.position[1] + HALF) / h, low = Math.min(11, Math.floor(r + 1e-6)), share = r - low, [, tip] = told(vertex); ok(Math.abs(tip - (rows[low] * (1 - share) + rows[low + 1] * share)) < 1e-6, `${tip} at row ${r}`); }
});

test('a point goes with the four bones that weigh the most, which weigh one together, and what it loses is told', async () => {
  // A strip of cloth over nine bones, each of them felt two and a half cells around: six of them reach some points.
  const bones = Array.from({length: 9}, (_, k) => ({name: 'rib-' + k, ...(k && {parent: 'rib-' + (k - 1)}), rest: {position: [k ? 1 : 0, 0, 0], rotation: [0, 0, 0, 1]}})), positions = [], faces = [], feel = (x, k) => Math.max(0, 1 - Math.abs(x - k) / 2.5) ** 2;
  for (let z = 0; z < 5; z++) for (let x = 0; x <= 8; x++) positions.push([x, 0, z]);
  for (let z = 0; z < 4; z++) for (let x = 0; x < 8; x++) { const a = 9 * z + x; faces.push({vertices: [a, a + 9, a + 1]}, {vertices: [a + 1, a + 9, a + 10]}); }
  const whole = positions.map(([x]) => bones.reduce((sum, _, k) => sum + feel(x, k), 0)), groups = Object.fromEntries(bones.map(({name}, k) => [name, positions.map(([x], i) => feel(x, k) / whole[i])]));
  const cooked = cookFigureGlb({mesh: {positions, faces, groups}}, {rig: {bones}, name: 'cloth'});
  // The five that reach a point of the middle: two are as light as one another, and the first of them is kept.
  const lost = positions.map((_, i) => { const all = Object.values(groups).map(group => group[i]).filter(Boolean).sort((a, b) => b - a); return all.slice(4).reduce((a, b) => a + b, 0); });
  ok(Math.max(...lost) > .01 && Math.abs(cooked.report.weightLeftOut - Math.max(...lost)) < 1e-12, `${cooked.report.weightLeftOut}`);
  const figure = openFigure(cooked.bytes), [body] = figure.bodies, {mesh} = await ask([{op: 'subdivide', scheme: 'loop', levels: 2}], body), {bytes, report} = figure.with({cloth: mesh}), names = Object.keys(mesh.groups);
  let most = 0, more = 0;
  for (const {position, joints, weights} of verticesOf(bytes)) {
    const i = mesh.positions.findIndex(p => p.every((v, k) => Math.fround(v) === position[k])), all = names.map((name, k) => [body.bones.indexOf(name), mesh.groups[name][i]]).filter(([, w]) => w > 0).sort(([j, v], [k, w]) => w - v || j - k), held = all.slice(0, 4), sum = held.reduce((total, [, w]) => total + w, 0);
    if (all.length > 4) more++;
    most = Math.max(most, 1 - sum);
    held.forEach(([joint, w], k) => ok(joints[k] === joint && Math.abs(weights[k] - w / sum) < 1e-7, `${joints} ${weights} for ${JSON.stringify(all)}`));
    ok(Math.abs(weights.reduce((a, b) => a + b, 0) - 1) < 3e-7);
  }
  ok(more > 50 && Math.abs(report.weightLeftOut - most) < 1e-6 && most > .005, `${more} points, ${most}`);
});

/** The widest that vertices which stand together at rest are apart at a pose: how far a seam opens. */
function widest(vertices, pose) {
  const together = new Map();
  let most = 0;
  for (const vertex of vertices) { const key = vertex.position.join(), at = placed(vertex, pose); if (!together.has(key)) together.set(key, at); else most = Math.max(most, far(at, together.get(key))); }
  return {most, places: together.size};
}
test('its parts and the seams of its texture stay closed however it bends, cut, stroked or made coarser', async () => {
  const figure = openFigure(tube(16)), [body] = figure.bodies, swept = {op: 'sculpt', brush: 'inflate', center: [RADIUS, 0, 0], radius: .12, strength: .03};
  const made = {
    cut: [{op: 'subdivide', scheme: 'loop', levels: 2}], stroked: [{op: 'subdivide', scheme: 'loop'}, swept],
    coarser: [{op: 'subdivide', scheme: 'loop', levels: 2}, {op: 'decimate', ratio: .1}, {op: 'transfer'}],
  };
  for (const [name, ops] of Object.entries(made)) {
    const {mesh} = await ask(ops, body), vertices = verticesOf(figure.with({tube: mesh}).bytes);
    for (const pose of POSES) { const {most, places} = widest(vertices, pose); ok(vertices.length > places + 10 && most === 0, `${name}: ${most} m`); }
  }
  // Each part on its own, as if they were two figures: the same stroke then opens the elbow, which this sees.
  const alone = [0, 1].map(slot => ({positions: body.mesh.positions, groups: body.mesh.groups, shapes: body.mesh.shapes, faces: body.mesh.faces.filter(({material}) => material === slot)})), parts = [];
  for (const mesh of alone) parts.push((await ask([swept], {mesh, creases: []})).mesh);
  const apart = parts.flatMap((mesh, slot) => mesh.positions.map((position, k) => ({k, slot, position}))), open = Math.max(...apart.filter(({slot}) => !slot).map(({k, position}) => far(position, apart.find(other => other.slot && other.k === k).position)).filter(gap => gap < .02));
  ok(open > .002, `${open} m`);
});

/** How far the vertices of a file are, at most, from where the formula has them. */
function wrong(bytes) {
  let worst = 0;
  for (const vertex of verticesOf(bytes)) for (const pose of POSES) worst = Math.max(worst, far(placed(vertex, pose), moved(vertex.position, pose)));
  return worst;
}
test('a level that is made coarser takes its bones and its shapes from the nearest place of the finer one', async () => {
  const figure = openFigure(tube(24)), {mesh: fine} = await ask([{op: 'subdivide', scheme: 'loop'}], figure.bodies[0]), own = wrong(figure.with({tube: fine}).bytes);
  // What it may be wrong by, beyond what the finer one is: how far it is from it, times how fast the weights go from one bone to the
  // other, and what a straight line misses of a curve between two rows of the finer one, where both bones are the furthest apart.
  const apart = 2 * Math.sin(MOST / 2) * Math.hypot(BLEND, RADIUS), slope = 1.875 / (2 * BLEND), between = (2 * HALF / 48) ** 2 / 8 * WEIGHT_CURVE * apart;
  for (const ratio of [.5, .2, .08]) {
    const {mesh, journal} = await ask([{op: 'decimate', ratio}, {op: 'transfer'}], {mesh: fine, creases: []}), {bytes, report} = figure.with({tube: mesh}), away = Number(/([\d.]+) mm de la surface/.exec(journal[1])[1]) / 1000, limit = own + away * slope * apart + between, worst = wrong(bytes);
    ok(report.triangles <= Math.round(fine.faces.length * ratio), JSON.stringify(report));
    ok(worst < limit, `${ratio}: ${worst} m, ${limit} allowed, ${away} away`);
    ok(worst < .004, `${ratio}: ${worst} m`);
  }
});

/** A file with one triangle more, that has twice the same corner. */
function withSliver(bytes) {
  const {json, binary} = readGlb(bytes, message => { throw new Error(message); }), {indices} = json.meshes[0].primitives[0], accessor = json.accessors[indices], view = json.bufferViews[accessor.bufferView], list = new Uint16Array(accessor.count + 3);
  list.set(new Uint16Array(binary.slice(view.byteOffset, view.byteOffset + view.byteLength).buffer)); list.set([0, 1, 0], accessor.count);
  const more = new Uint8Array(binary.length + list.byteLength + 2); more.set(binary); more.set(new Uint8Array(list.buffer), binary.length);
  json.bufferViews.push({buffer: 0, byteOffset: binary.length, byteLength: list.byteLength}); accessor.bufferView = json.bufferViews.length - 1; accessor.count += 3; json.buffers[0].byteLength = more.length & ~3;
  return writeGlb(json, more.subarray(0, more.length & ~3));
}
/** The same file with its document changed by hand. */
function edited(bytes, change) {
  const {json, binary} = readGlb(bytes, message => { throw new Error(message); });
  change(json);
  return writeGlb(json, binary);
}
test('two meshes of one skeleton are one surface, where a shape that only one of them has moves nothing of the other', async () => {
  // The upper half is a mesh of its own, and swells far above the elbow alone.
  const high = tubeOf(12), up = ([x, y, z]) => { const by = y > .12 ? .5 * (y - .12) : 0; return [x * by, 0, z * by]; };
  high.shapes = {swell: high.positions.map(up)};
  const whole = cookFigureGlb({mesh: high}, {rig: RIG, clips: {bend: {...CLIPS.bend, keys: CLIPS.bend.keys.map(({tick, pose}) => ({tick, pose}))}}, name: 'tube'}).bytes, split = edited(whole, json => {
    const [{primitives: [low, top], ...mesh}] = json.meshes; delete low.targets;
    json.meshes = [{primitives: [low]}, {...mesh, primitives: [top]}];
    json.nodes.push({name: 'upper', mesh: 1, skin: 0}); json.scenes[0].nodes.push(json.nodes.length - 1);
  });
  const figure = openFigure(split), [body] = figure.bodies;
  deepEqual([figure.bodies.length, body.name, body.parts, body.mesh.positions.length, body.shapes], [1, 'tube', [0, 1], 13 * 16, ['swell']]);
  // A stroke just over the elbow, and a finer cut: the shape reaches down to points that both meshes have, and is held there.
  const {mesh} = await ask([{op: 'subdivide', scheme: 'loop', levels: 2}, {op: 'sculpt', brush: 'inflate', center: [RADIUS, .02, 0], radius: .15, strength: .02}], body), lowered = {...mesh, shapes: {swell: mesh.shapes.swell.map((d, k) => Math.abs(mesh.positions[k][1]) < .1 ? [0, .01, 0] : d)}};
  const vertices = verticesOf(figure.with({tube: lowered}).bytes), shared = vertices.filter(({mesh: m, position}) => m === 1 && vertices.some(other => other.mesh === 0 && far(other.position, position) === 0));
  ok(shared.length > 32 && shared.every(({shapes: [d]}) => d.every(x => x === 0)), `${shared.length}`);
  ok(vertices.some(({mesh: m, position, shapes: [d]}) => m === 1 && position[1] < .1 && d[1] > .009));
  for (const pose of POSES) equal(widest(vertices, pose).most, 0);
});

test('a sharp edge stays one, a sheet with two faces keeps both, and a triangle of nothing is left out', async () => {
  // A square tube: its four edges are sharp, however its texture runs.
  const square = tubeOf(6, 4), corner = k => { const a = Math.PI / 2 * (k % 4); return [Math.sin(a), 0, Math.cos(a)]; };
  const mesh = {...square, faces: square.faces.map(face => { const side = Math.min(...face.vertices.map(v => v % 4)) === 0 && face.vertices.some(v => v % 4 === 3) ? 3 : Math.min(...face.vertices.map(v => v % 4)), [p, q] = [corner(side), corner(side + 1)], normal = p.map((x, k) => (x + q[k]) / Math.SQRT2); return {...face, normals: [normal, normal, normal]}; })};
  const creases = Array.from({length: 6}, (_, r) => [0, 1, 2, 3].map(s => [4 * r + s, 4 * r + s + 4])).flat(), cooked = cookFigureGlb({mesh: {...mesh, faces: mesh.faces.map(({normals, ...face}) => face)}, creases}, {rig: RIG, name: 'tube'}).bytes, figure = openFigure(cooked), [body] = figure.bodies;
  const along = list => new Set(list.map(pair => pair.map(v => body.mesh.positions[v].map(x => x.toFixed(3)).join()).sort().join(' ')));
  equal(body.creases.length, 24); deepEqual(along(body.creases), new Set(creases.map(pair => pair.map(v => square.positions[v].map(x => Math.fround(x).toFixed(3)).join()).sort().join(' '))));
  const {mesh: cut} = await ask([{op: 'subdivide', scheme: 'loop', levels: 2}], body);
  for (const {position: [x, , z], normal} of verticesOf(figure.with({tube: cut}).bytes)) { const [a, b] = [Math.sign(x) || 1, Math.sign(z) || 1]; ok(Math.abs(x) + Math.abs(z) > .0999, 'its sides are flat'); ok(Math.abs(Math.abs(normal[0]) - Math.SQRT1_2) < 1e-3 && Math.abs(Math.abs(normal[2]) - Math.SQRT1_2) < 1e-3 && normal[0] * a + normal[2] * b > -.01, `${normal} at ${x} ${z}`); }
  // Cloth with a face on each side: two sheets that touch and are of one another along their hems alone, which are sharp.
  const cloth = tubeOf(6), both = {...cloth, positions: [...cloth.positions, ...cloth.positions], faces: [...cloth.faces, ...cloth.faces.map(({vertices: [a, b, c], uv, material}) => ({vertices: [a, c, b].map(v => v + cloth.positions.length), uv: [uv[0], uv[2], uv[1]], material}))]};
  for (const name of ['base', 'tip']) both.groups = {...both.groups, [name]: [...cloth.groups[name], ...cloth.groups[name]]};
  both.shapes = {swell: [...cloth.shapes.swell, ...cloth.shapes.swell]};
  const two = openFigure(cookFigureGlb({mesh: both}, {rig: RIG, name: 'tube'}).bytes), [sheet] = two.bodies;
  deepEqual([sheet.mesh.positions.length, sheet.creases.length], [both.positions.length - 32, 32]); equal((await ask([{op: 'subdivide', scheme: 'loop'}], sheet)).mesh.faces.length, 4 * both.faces.length);
  // A sliver, as strips have from one row to the next, shows nothing: it is told, and is not in what the editor is given.
  const thin = openFigure(withSliver(tube(12))), [left] = thin.bodies;
  deepEqual([left.flat, left.mesh.faces.length], [1, 12 * 32]);
});

/** What moves a file: its nodes, its bones at rest and its clips, with their numbers. */
function mover(bytes) {
  const {json, binary} = readGlb(bytes, message => { throw new Error(message); }), raw = index => { const {bufferView, byteOffset = 0, ...rest} = json.accessors[index], view = json.bufferViews[bufferView]; return [rest, byteOffset, sha(binary.subarray(view.byteOffset, view.byteOffset + view.byteLength))]; };
  return JSON.stringify([json.nodes, json.scenes, (json.skins ?? []).map(({inverseBindMatrices, ...skin}) => [skin, raw(inverseBindMatrices)]), json.animations?.map(({samplers, ...rest}) => [rest, samplers.map(({input, output, ...sampler}) => [sampler, raw(input), raw(output)])])]);
}
test('what moves it is carried as it is, to the byte, whatever its surface becomes; parts that go with one node each stay their own', async () => {
  const bytes = tube(12), figure = openFigure(bytes), {mesh} = await ask([{op: 'subdivide', scheme: 'loop', levels: 2}], figure.bodies[0]);
  equal(mover(figure.with({tube: mesh}).bytes), mover(bytes));
  // A file of another hand: a skin, a shape, turns, and no normals, which it is not given.
  const leaf = new Uint8Array(leafAsset(1, true, true).bytes), other = openFigure(leaf), [sheet] = other.bodies, again = other.with({Sheet: sheet}).bytes;
  deepEqual([sheet.name, sheet.bones, sheet.shapes, other.joints, other.clips], ['Sheet', ['Base', 'Tip'], ['bow'], ['Base', 'Tip'], ['flex']]);
  equal(mover(again), mover(leaf)); deepEqual(verticesOf(again), verticesOf(leaf).map(vertex => { const all = vertex.joints.map((joint, k) => [joint, vertex.weights[k]]).filter(([, w]) => w); while (all.length < 4) all.push([0, 0]); return {...vertex, joints: all.map(([joint]) => joint), weights: all.map(([, w]) => w)}; }));
  equal(verticesOf(again)[0].normal, undefined);
  // Two wheels of one mesh and a box, no skeleton: a body for each mesh, and no bones in it.
  const box = tubeOf(2, 4), rigid = edited(cookFigureGlb({mesh: {positions: box.positions, faces: box.faces.map(({vertices, uv}) => ({vertices, uv})), groups: {base: box.positions.map(() => 1)}}}, {rig: {bones: [RIG.bones[0]]}, name: 'wheel'}).bytes, json => {
    for (const {attributes} of json.meshes[0].primitives) { delete attributes.JOINTS_0; delete attributes.WEIGHTS_0; }
    delete json.skins; json.nodes = [{name: 'left', mesh: 0, translation: [-1, 0, 0]}, {name: 'right', mesh: 0, translation: [1, 0, 0]}]; json.scenes[0].nodes = [0, 1];
  }), cart = openFigure(rigid), [wheel] = cart.bodies;
  deepEqual([cart.bodies.length, wheel.name, wheel.bones, wheel.mesh.groups, cart.joints], [1, 'left', [], undefined, []]);
  const {report} = cart.with({left: (await ask([{op: 'subdivide', scheme: 'loop'}], wheel)).mesh});
  deepEqual(report, {triangles: 64, vertices: report.vertices, weightLeftOut: 0});
});

test('what does not follow an edit is refused by its name, and so is a document that is not of this figure', () => {
  const bytes = tube(12), figure = openFigure(bytes), [body] = figure.bodies, {mesh} = body, with_ = change => () => figure.with({tube: {...mesh, ...change}});
  const named = edited(bytes, json => { const [{attributes}] = json.meshes[0].primitives; attributes.TANGENT = attributes.WEIGHTS_0; attributes.TEXCOORD_1 = attributes.TEXCOORD_0; });
  throws(() => openFigure(named), /TANGENT does not follow an edit: leave it out with \{leave: \['TANGENT'\]\}/);
  throws(() => openFigure(named, {leave: ['TANGENT']}), /TEXCOORD_1/);
  equal(verticesOf(openFigure(named, {leave: ['TANGENT', 'TEXCOORD_1']}).with({tube: body}).bytes).length, verticesOf(bytes).length);
  // One colour a point is carried; one that changes at an edge has no point to be of.
  const tint = ([x, y]) => [.5 + 4 * x, .5 + y, .25, 1], painted = figure.with({tube: {...mesh, colors: mesh.positions.map(tint)}});
  equal(readGlb(painted.bytes, String).json.meshes[0].primitives[0].attributes.COLOR_0, undefined, 'a file without colours is given none');
  const plain = tubeOf(12), colored = cookFigureGlb({mesh: {...plain, colors: plain.positions.map(tint)}}, {rig: RIG, name: 'tube'}).bytes, [held] = openFigure(colored).bodies;
  ok(held.mesh.colors.every((color, k) => far(color, tint(held.mesh.positions[k])) < 1e-6));
  const seamed = edited(colored, json => { const [low, high] = json.meshes[0].primitives; high.attributes.COLOR_0 = low.attributes.COLOR_0; if (json.accessors[low.attributes.COLOR_0].count !== json.accessors[high.attributes.POSITION].count) throw new Error('two halves'); });
  throws(() => openFigure(seamed), /COLOR_0 changes across an edge/); equal(openFigure(seamed, {leave: ['COLOR_0']}).bodies[0].mesh.colors, undefined);
  const zeros = mesh.positions.map(() => 0);
  for (const [change, reason] of [
    [{groups: {...mesh.groups, tail: zeros}}, /no bone is called tail/], [{groups: {base: zeros}}, /point 0 goes with no bone/], [{groups: {base: mesh.groups.base.slice(1)}}, /one weight a point/], [{groups: {base: zeros.map(() => -1), tip: zeros.map(() => 2)}}, /less than nothing/],
    [{shapes: {frown: mesh.shapes.swell}}, /no shape is called frown/], [{shapes: {swell: [[0, 0, 0]]}}, /three numbers a point/], [{faces: [{vertices: [0, 1, 17, 16]}]}, /no triangle/], [{faces: [{vertices: [0, 1, 9999]}]}, /not there/],
    [{faces: mesh.faces.filter(({material}) => material === 0)}, /no face is left of its part 1/], [{faces: mesh.faces.map(face => ({...face, material: 2}))}, /no part has the number 2/], [{positions: mesh.positions.map(() => [0, 0, 0])}, /cancel|too thin/], [{positions: [[0, 0, NaN]]}, /finite numbers/],
    [{faces: [...mesh.faces, {...mesh.faces[0], vertices: [mesh.faces[0].vertices[0], mesh.faces[0].vertices[1], 100]}]}, /more than two faces/],
  ]) throws(with_(change), reason);
  throws(() => figure.with({arm: mesh}), /no body is called arm/); throws(() => figure.with([mesh]), /by the names/); throws(() => openFigure(bytes.subarray(1)), /GLB/);
  for (const [options, reason] of [[{}, /rig: expected an object/], [{rig: {bones: [{name: 'tube'}]}, name: 'tube'}, /none of its bones has/], [{rig: {bones: [RIG.bones[1], RIG.bones[0]]}}, /a parent is listed before its children/],
    [{rig: RIG, clips: {x: {length: 1, keys: [{tick: 0, pose: {arm: {}}}]}}}, /clips\.x\.keys\[0\]\.pose\.arm: not a bone/], [{rig: RIG, clips: {x: {length: 1, keys: []}}}, /clips\.x\.keys/], [{rig: RIG, clips: {x: {length: 1, keys: [CLIPS.bend.keys[0], {tick: 1, pose: {}}]}}}, /poses the same bones/],
    [{rig: RIG, clips: {x: {length: 1, keys: [{tick: 0, pose: {}, morphs: {arm: 1}}]}}}, /no shape/], [{rig: RIG, ticksPerSecond: 0}, /ticks/]]) throws(() => cookFigureGlb({mesh: plain}, options), reason);
  equal(inspectLocalGlb(bytes, {}, POSITION_MORPH_PROFILE).joints, 2);
});
