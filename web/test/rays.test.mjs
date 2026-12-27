import assert from 'node:assert/strict';
import test from 'node:test';
import {Color, Matrix4, MeshBasicMaterial, PerspectiveCamera, RectAreaLight, ShaderMaterial, Vector3, Vector4} from 'three';
import {sheet} from '../examples/same-picture/scenes.mjs';
import {EFFECTS} from '../src/effects-shader.js';
import {createRays} from '../src/rays-scene.js';
import {createTraced} from '../src/rays-three.js';
import {RAYS} from '../src/rays-shader.js';
import {SCREEN} from '../src/finish-shader.js';
import {AROUND, HEAD, MAPS, VIEW} from '../src/rays-view.js';
import {buildSceneV2} from '../src/scene-v2.js';
import {createSky, skyOf} from '../src/sky.js';
import {DAY, SLOPE} from '../src/sky-shader.js';

/** A document as it is written for rays, and what a texel of it says. */
function written(source, options) {
  const built = buildSceneV2({version: '2', ...source});
  built.scene.updateMatrixWorld(true);
  const rays = createRays({version: '2', ...source}, built.objects, built.scene, {effects: built.effects, ...options}), read = name => at => Array.from(rays.set[name].value.image.data.subarray(4 * at, 4 * at + 4));
  return {built, rays, texel: read('raData'), piece: read('raMeshes'), update: () => { built.scene.updateMatrixWorld(true); return rays.update(); }, close() { rays.dispose(); built.dispose(); }};
}
const near = (a, b, far = 1e-6, about = '') => assert.ok(a.length === b.length && a.every((v, k) => Math.abs(v - b[k]) <= far), `${about} ${a} for ${b}`);
/** Where a place of the world is in the frame of a solid, by its texels. */
const into = (texel, first, k, point) => [0, 1, 2].map(r => { const row = texel(first + 7 * k + r), centre = [0, 1, 2].map(c => texel(first + 7 * k + c)[3]); return row.slice(0, 3).reduce((sum, v, c) => sum + v * (point[c] - centre[c]), 0); });
/** The items under a tree: every box holds what is under it. */
function under(read, root, step = 1) {
  const items = [], jobs = [[root, 0, null]];
  let deep = 0;
  while (jobs.length) {
    const [at, level, over] = jobs.pop(), low = read(at), high = read(at + 1);
    if (over) assert.ok([0, 1, 2].every(c => low[c] >= over[0][c] - 1e-5 && high[c] <= over[1][c] + 1e-5));
    deep = Math.max(deep, level);
    if (high[3] > 0) for (let k = 0; k < high[3]; k++) items.push(low[3] + step * k);
    else for (const child of [low[3], low[3] + 2]) jobs.push([child, level + 1, [low, high]]);
  }
  return {items, deep};
}

test('each solid is told by the way from the world to the frame where it is one high, whatever it is in, turned by or stretched to', () => {
  const nodes = [{id: 'a', position: [1, 2, 3], rotation: [0, 0, 90], scale: 2, primitive: {kind: 'box', width: 1, height: 3, depth: .5}}, {id: 'b', parent: 'a', position: [0, 1, 0], primitive: {kind: 'capsule', radius: .5, halfHeight: 1.5}},
    {id: 'c', position: [-2, 0, 0], primitive: {kind: 'quad', width: 2, height: 4}}, {id: 'd', instances: [{position: [0, 0, 1]}, {position: [0, 0, 5], scale: [1, 2, 3]}], primitive: {kind: 'arrow', length: 2, radius: .1}}];
  const {texel, rays, update, close} = written({nodes});
  assert.equal(update(), 'RA_ARROWS');
  const [first] = rays.set.raFrom.value;
  assert.deepEqual(rays.set.raMany.value, [5, 0, 2]);
  // A turn takes the width of the box up, and twice as much of it: its corner is one along each of its axes.
  near(into(texel, first, 0, [1 - 3, 2 + 1, 3 + .5]), [1, 1, 1]);
  // On the axis of the one it is in, twice as large: its top is four further, across.
  near(into(texel, first, 1, [1 - 2 - 4, 2, 3]), [0, 1, 0]);
  near([texel(first + 7 + 3)[2]], [.25]);
  // A quad is a floor that was turned up: what is along its own frame is as high as it is, and it looks at +z.
  near(into(texel, first, 2, [-1, 2, 0]), [1, 0, -1]);
  near(into(texel, first, 2, [-2, 0, 1]), [0, 1, 0]);
  near(into(texel, first, 4, [.1 * 2.6, 2, 5]), [1, 1, 0]);
  assert.deepEqual([0, 1, 2, 3, 4].map(k => texel(first + 7 * k + 3)[0]), [1, 4, 2, 5, 5]);
  assert.deepEqual(under(texel, rays.set.raFrom.value[1]).items.sort(), [0, 1, 2, 3, 4]);
  close();
});

test('a mesh is told by its triangles, once each, under a tree that a ray can remember', () => {
  const mesh = sheet({n: 40, m: 30, colors: (s, t) => [s, t, .5]}), nodes = [{id: 'a', position: [3, 0, 0], scale: [1, 2, 1], material: 'm', mesh}, {id: 'b', material: 'm', mesh}], materials = [{id: 'm', vertexColors: true}];
  const {texel, piece, rays, update, built, close} = written({nodes, materials});
  assert.equal(update(), 'RA_MESHES');
  const [first] = rays.set.raFrom.value, roots = [0, 1].map(k => texel(first + 7 * k + 3)[3]), {items, deep} = under(piece, roots[0], 9);
  assert.equal(new Set(items).size, 2400); assert.equal(items.length, 2400); assert.ok(deep <= 31);
  // Two nodes have a geometry each: each has its own triangles.
  assert.notEqual(roots[0], roots[1]);
  const half = texel(first + 6).slice(0, 3), middle = texel(first + 5).slice(0, 3), {indices, positions, normals, uvs, colors} = mesh, at = (list, wide, i) => list.slice(wide * i, wide * (i + 1));
  const nearest = ([x, y, z]) => { let found = -1, least = 1e-10; for (let i = 0; 3 * i < positions.length; i++) { const far = (positions[3 * i] - x) ** 2 + (positions[3 * i + 1] - y) ** 2 + (positions[3 * i + 2] - z) ** 2; if (far < least) { least = far; found = i; } } return found; };
  const theirs = new Set(Array.from({length: 2400}, (_, t) => at(indices, 3, t).join()));
  for (const item of items) {
    const corners = [0, 1, 2].map(k => nearest(piece(item + k).slice(0, 3).map((v, c) => v * half[c] + middle[c])));
    assert.ok(theirs.delete(corners.join()), 'a triangle of the sheet, once');
    near([0, 1, 2].flatMap(k => piece(item + 3 + k).slice(0, 3).map((v, c) => v / half[c])), corners.flatMap(i => at(normals, 3, i)), 1e-4);
    near([0, 1, 2, 3, 4, 5].map(k => piece(item + k)[3]), corners.flatMap(i => at(uvs, 2, i)), 1e-5);
    near([0, 1, 2].flatMap(k => piece(item + 6 + k).slice(0, 3)), corners.flatMap(i => at(colors, 3, i)), 1e-5);
  }
  // Its triangles are cut again when its points have moved, and not when it has.
  const {version} = rays.set.raMeshes.value;
  built.objects.get('a').position.x = 1; update();
  assert.equal(rays.set.raMeshes.value.version, version);
  const {position} = built.objects.get('a').geometry.attributes;
  position.array[2] += .5; position.needsUpdate = true; update();
  assert.ok(rays.set.raMeshes.value.version > version);
  close();
  // Each one half as large as the one before, and half as far: the best cut takes three away at a time.
  const nested = [[[-900, -900, -900], [900, -900, -900], [0, 900, -900]], ...Array.from({length: 120}, (_, k) => { const far = 900 * 2 ** -k; return [[-far / 2, -far / 2, far], [far / 2, -far / 2, far], [0, far / 2, far]]; })], corners = 3 * nested.length;
  const deepest = written({nodes: [{id: 'a', mesh: {positions: nested.flat(2), normals: Array.from({length: 3 * corners}, (_, k) => k % 3 >> 1), indices: Array.from({length: corners}, (_, k) => k)}}]});
  deepest.update();
  const nest = under(deepest.piece, deepest.texel(deepest.rays.set.raFrom.value[0] + 3)[3], 9);
  assert.ok(nest.items.length === nested.length && nest.deep <= 31, `${nest.items.length} under ${nest.deep}`);
  deepest.close();
});

test('it is written again when something has changed, and only then', () => {
  const nodes = [{id: 'a', material: 'm', castsShadow: true, primitive: {kind: 'box'}}, {id: 'b', material: 'n', position: [3, 0, 0], primitive: {kind: 'sphere'}}], materials = [{id: 'm', baseColor: '#ffffff'}, {id: 'n', baseColor: [0, 0, 1], roughness: .2}], lights = [{kind: 'point', position: [0, 1, 0], intensity: 2, distance: 4, decay: 1}];
  const {texel, rays, update, built, close} = written({nodes, materials, lights}), version = () => rays.set.raData.value.version, matter = k => texel(rays.set.raFrom.value[2] + k), lamp = k => texel(rays.set.raFrom.value[3] + k);
  assert.equal(update(), '');
  const before = version(), a = built.objects.get('a'), b = built.objects.get('b'), changes = [];
  assert.equal(update(), ''); assert.equal(version(), before);
  const changed = work => { const from = version(); work(); const features = update(); changes.push(version() > from); return features; };
  changed(() => { b.material.color.set(1, .5, 0); }); near(matter(8), [1, .5, 0, 0]);
  changed(() => { b.material.roughness = .7; }); near([matter(9)[3]], [.7]);
  changed(() => { b.position.y = 2; }); near(into(texel, rays.set.raFrom.value[0], 1, [3, 2.5, 0]), [0, 1, 0]);
  changed(() => { a.castShadow = false; a.receiveShadow = true; }); assert.equal(texel(rays.set.raFrom.value[0] + 3)[1], 2);
  changed(() => { built.scene.traverse(o => { if (o.isPointLight) o.intensity = 5; }); }); near(lamp(2), [5, 5, 5, 1]); near(lamp(1), [0, 1, 0, 4]);
  // Clear now, it is listed as such and the shader has to know of it.
  assert.equal(changed(() => { a.material.transmission = 1; a.material.attenuationColor.set(.5, 1, 1); a.material.attenuationDistance = 2; }), 'RA_CLEAR');
  assert.deepEqual(rays.set.raMany.value, [2, 1, 1]); near(matter(2), [Math.log(2) / 2, 0, 0, 1.5]); assert.equal(texel(rays.set.raClear.value)[0], 0);
  changed(() => { a.visible = false; });
  assert.deepEqual(rays.set.raMany.value, [1, 0, 1]); assert.equal(rays.first(a), -1); assert.equal(rays.first(b), 0);
  assert.ok(changes.every(Boolean), changes.join());
  close();
});

test('a surface that lets everything by is one that is not there, and what no ray can follow is refused', () => {
  const faint = written({nodes: [{id: 'a', material: 'm', primitive: {kind: 'box'}}], materials: [{id: 'm', opacity: .2, alphaCutoff: .5}]});
  faint.update();
  // Nothing of its own, and what is behind it.
  assert.deepEqual(faint.texel(faint.rays.set.raFrom.value[2] + 3).map((v, k) => k === 2 ? 0 : v), [0, 0, 0, 1]);
  faint.close();
  const pane = written({nodes: [{id: 'pane', material: 'm', primitive: {kind: 'quad'}}], materials: [{id: 'm', transmission: 1, thickness: 1}]});
  assert.throws(pane.update, /node pane lets light through and holds nothing/);
  pane.close();
  const wide = written({nodes: [{id: 'a', primitive: {kind: 'box'}}]});
  wide.built.scene.add(new RectAreaLight());
  assert.throws(wide.update, /RectAreaLight/);
  wide.close();
});

test('what a ray goes through is told after the rest: each thing with its box, in the order of the document, as it is at that moment', () => {
  const nodes = [{id: 'a', position: [2, 0, 0], rotation: [0, 90, 0], scale: 2, primitive: {kind: 'box', width: 1, height: 1, depth: 1}}, {id: 'b', material: 'steel', primitive: {kind: 'sphere'}}], materials = [{id: 'steel', metallic: .5}, {id: 'glass', transmission: .5}];
  const effects = [{id: 'mark', kind: 'decals', attach: 'a', size: [2, 1], position: [0, .5, 0], rotation: 90, color: '#ff0000', opacity: .5, pattern: 'splat', blend: 'additive', seed: 256}, {id: 'sign', kind: 'billboards', icon: 'arrow', attach: 'a', size: .5, position: [0, 1, 0]}, {id: 'said', kind: 'billboards', text: 'A'},
    {id: 'rim', kind: 'glow', attach: 'a', scale: 1.5, intensity: 3, power: 4, color: '#00ff00'}, {id: 'sparks', kind: 'particles', rate: 4, lifetime: 1, speed: [1, 1], colorOverLife: ['#808080', '#808080'], sizeOverLife: [.2, .2], alphaOverLife: [1, 1], sprite: 'smoke', seed: 512}, {id: 'sea', kind: 'water', size: [4, 2], segments: 8, position: [0, 3, 0]}, {id: 'mist', kind: 'volume', size: [2, 4, 6], position: [0, 0, 5], seed: 7}, {id: 'off', kind: 'glow', attach: 'b', enabled: false}];
  const {texel, rays, update, built, close} = written({nodes, materials, effects});
  built.effects.update(.6, built.camera);
  assert.equal(update(), 'RA_LAYERS RA_WATERS RA_MISTS RA_SHELLS RA_SQUARES');
  const [first, root, many, others] = rays.set.raOver.value, row = (k, r) => texel(first + 4 * k + r), code = k => row(k, 0)[3];
  assert.equal(rays.set.raMoment.value, .6);
  // Two solids and a shell, that is none of them; three particles were sent; letters are the page's, and the last is turned off.
  assert.deepEqual([rays.set.raMany.value[0], many], [2, 8]);
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 7].map(code), [1 + 8 + 16 * 6, 16 * 5, 5 + 8, 16 * 2, 16 * 2, 16 * 2, 3, 4]);
  assert.deepEqual([root, others].map(at => under(texel, at).items.sort((a, b) => a - b)), [[0, 1, 2, 3, 4, 5, 6, 7], [0, 2, 6, 7]]);
  // Twice as large as it says, turned with what it is on and then by itself: two metres from its middle along x, and one along z,
  // its sides are.
  near(row(0, 0).slice(0, 3), [2, 1.006, 0]); near([row(0, 1)[3], ...row(0, 3)], [.25, 1, 0, 0, .5]);
  const across = row(0, 1).slice(0, 3), up = row(0, 2).slice(0, 3), dot = (a, b) => a.reduce((sum, v, k) => sum + v * b[k], 0);
  near([dot(across, [2, 0, 0]), dot(across, [0, 1, 0]), dot(up, [0, 0, 1])].map(Math.abs), [1, 0, 1], 1e-6); near([Math.hypot(...across), Math.hypot(...up)], [.5, 1]);
  near(row(1, 0).slice(0, 3), [2, 2, 0]); near(row(1, 1).slice(0, 2), [.5, .5]);
  // The shell is around the box, half as large again.
  assert.equal(row(2, 0)[0], 2); near(row(2, 1).slice(0, 2), [3, 4]); near(texel(rays.set.raFrom.value[0] + 7 * 2 + 4).slice(0, 3), [1.5, 1.5, 1.5]);
  // Sent every quarter of a second, and a metre a second up.
  near([3, 4, 5].map(k => row(k, 0)[1]).sort(), [.1, .35, .6], 1e-6); near(row(3, 3), [.2158605, .2158605, .2158605, 1]); near([row(3, 1)[3]], [.5 + 128 / 255]);
  const sea = row(6, 0)[0], mist = row(7, 0)[0];
  near([3, 4, 5].map(k => texel(sea + k)[3]), [4, 2, 8]); near(into(texel, sea, 0, [0, 3.5, 1]), [0, .5, 1]); near(texel(mist + 3), [1, 2, 3, .5]); near(texel(mist + 6), [7, 0, 0, 0]);
  // Nothing has moved but time: they are written again, and nothing else is.
  const solids = rays.set.raFrom.value;
  built.effects.update(.7, built.camera); update();
  assert.equal(rays.set.raMoment.value, .7); near([3, 4, 5].map(k => row(k, 0)[1]).sort(), [.2, .45, .7], 1e-6); assert.equal(rays.set.raFrom.value, solids);
  // What a host turns off is not there, what it turns on is, and the shaders are those of all that has been.
  built.effects.objects.get('mark').visible = false; built.effects.objects.get('off').visible = true; built.objects.get('a').position.y = 1;
  assert.equal(update(), 'RA_LAYERS RA_WATERS RA_MISTS RA_SHELLS RA_SQUARES');
  assert.equal(rays.set.raOver.value[2], 8); near(texel(rays.set.raOver.value[0]).slice(0, 3), [2, 3, 0]); assert.equal(texel(rays.set.raOver.value[0] + 4 * 7 + 3)[3], 1);
  // Where nothing turns a ray, none looks for the squares under a tree.
  built.objects.get('b').material.metalness = 0; update(); assert.deepEqual(rays.set.raOver.value.map(at => at > 0), [true, false, true, true]);
  close();
  const clear = written({nodes: [{...nodes[1], material: 'glass'}], materials, effects: [effects.find(({id}) => id === 'sparks')]});
  clear.built.effects.update(.6, clear.built.camera); clear.update();
  assert.deepEqual(clear.rays.set.raOver.value.map(at => at > 0), [true, true, true, false]);
  clear.close();
  const plain = written({nodes, materials, effects: [effects[2]]});
  assert.equal(plain.update(), ''); assert.deepEqual([plain.rays.set.raOver.value, plain.rays.set.raPlaces.value], [[0, 0, 0, 0], [0, 1, 1]]);
  plain.close();
});

test('every square that a ray of the picture goes through is in the list of its place, from the nearest on, and the later one first of two that are as far', () => {
  const random = (seed => () => (seed = (seed * 48271) % 2147483647) / 2147483647)(7), between = (a, b) => a + (b - a) * random();
  // Some before the eye and behind it, some as far as others, some at the edges of the picture and some all over it.
  const some = () => Array.from({length: 64}, (_, k) => ({id: 's' + k, kind: 'billboards', icon: 'star', size: k % 32 ? between(.02, 1) : 6, position: [between(-5, 5), between(-4, 4), k % 3 ? between(-6, 6) : Math.round(between(-6, 2))]}));
  const cameras = [{position: [0, 0, 5], target: [0, 0, 0], fov: 50, near: .5}, {position: [3, 2, 4], target: [0, .5, 0], fov: 75}, {kind: 'orthographic', position: [0, 0, 5], target: [0, 0, 0], left: -4, right: 4, top: 3, bottom: -3}, {kind: 'orthographic', position: [2, 3, 4], target: [0, 0, 0], left: -1, right: 4, top: 3, bottom: 0}];
  for (const [camera, signs] of cameras.flatMap(camera => Array.from({length: 5}, () => [camera, some()]))) {
    const {texel, rays, update, built, close} = written({camera, nodes: [{id: 'a', primitive: {kind: 'box'}}], effects: signs}), {camera: eye} = built;
    if (eye.isPerspectiveCamera) { eye.aspect = 1.6; eye.updateProjectionMatrix(); }
    built.effects.update(0, eye); update();
    const [first] = rays.set.raOver.value, [from, across, up] = rays.set.raPlaces.value, number = at => texel(at >> 2)[at & 3], [right, over, back] = [0, 1, 2].map(k => new Vector3().setFromMatrixColumn(eye.matrixWorld, k));
    const squares = signs.map((_, k) => ({k, at: new Vector3(...texel(first + 4 * k)), half: texel(first + 4 * k + 1)}));
    let met = 0, listed = 0;
    for (let n = 0; n < 1000; n++) {
      // Some of them where two places meet.
      const [x, y] = [across, up].map(count => n % 4 ? random() : Math.min(Math.floor(random() * count) + (n % 8 ? 1e-7 : 1 - 1e-7), count - 1e-7) / count), start = new Vector3(2 * x - 1, 2 * y - 1, -1).unproject(eye), way = new Vector3(2 * x - 1, 2 * y - 1, 1).unproject(eye).sub(start);
      const through = squares.map(({k, at, half}) => { const q = at.clone().sub(start), t = q.dot(back) / way.dot(back); return {k, t, on: way.clone().multiplyScalar(t).sub(q), half, far: at.dot(back)}; }).filter(({t, on, half: [w, h]}) => t >= 0 && Math.abs(on.dot(right)) <= w && Math.abs(on.dot(over)) <= h);
      through.sort((a, b) => Math.abs(a.far - b.far) < 1e-6 ? b.k - a.k : b.far - a.far);
      const place = across * Math.floor(y * up) + Math.floor(x * across), told = 4 * from + 2 * place, list = Array.from({length: number(told + 1)}, (_, i) => number(number(told) + i));
      met += through.length; listed += list.length;
      let at = -1;
      for (const {k} of through) { const next = list.indexOf(k, at + 1); assert.ok(next > at, `${k} of ${through.map(s => s.k)} in ${list}`); at = next; }
    }
    // And hardly any more than those are in it.
    assert.ok(met > 300 && listed < 2 * met, `${listed} for ${met}`);
    close();
  }
});

test('the nodes of a page wear the law of rays for the time of a frame, and are told which solid they are and where the eye is', () => {
  const source = {version: '2', camera: {position: [0, 0, 5], target: [0, 0, 0], fov: 90, near: .5, far: 40}, environment: {sky: {mode: 'gradient', zenith: '#204080'}, fog: {mode: 'exp2', density: .1}}, nodes: [{id: 'a', primitive: {kind: 'box'}}, {id: 'b', instances: [{}, {position: [2, 0, 0]}], primitive: {kind: 'sphere'}}, {id: 'c', visible: false, primitive: {kind: 'box'}}]};
  const built = buildSceneV2(source), {camera, objects} = built, sky = built.environment.skyMesh, traced = createTraced(source, objects, built.scene, camera, {sky, empty: new Color(0)}), [a, b, c] = ['a', 'b', 'c'].map(id => objects.get(id)), own = [a, b, c].map(o => o.material), hook = () => {};
  a.onBeforeRender = hook;
  traced.update();
  assert.deepEqual(traced.material.defines, {RA_FACETS: 16, RA_SKY: 1, RA_FOG: 1});
  const compiled = traced.material.version;
  traced.update(); assert.equal(traced.material.version, compiled);
  traced.wear();
  assert.ok([a, b].every(o => o.material === traced.material) && c.material === own[2]);
  camera.aspect = 2; camera.updateProjectionMatrix();
  const {uniforms} = traced.material, view = {getCurrentViewport: into => into.set(10, 20, 400, 200)};
  b.onBeforeRender(view, built.scene, camera, b.geometry, traced.material);
  assert.equal(uniforms.raOnly.value, 1);
  near(uniforms.raEye.value.toArray(), [0, 0, 5]); near(uniforms.raFront.value.toArray(), [0, 0, -1]); near(uniforms.raRight.value.toArray(), [1, 0, 0]);
  // At one metre, a view of a right angle is a metre high each way, and twice as wide.
  near(uniforms.raLens.value.toArray(), [2, 1, 0, 0]); near(uniforms.raPort.value.toArray(), [10, 20, 400, 200]); near(uniforms.raClip.value.toArray(), [.5, 40]);
  // Another pass has materials of its own.
  uniforms.raOnly.value = 9; b.onBeforeRender(view, built.scene, camera, b.geometry, new ShaderMaterial()); assert.equal(uniforms.raOnly.value, 9);
  traced.bare();
  assert.deepEqual([a, b, c].map(o => o.material), own);
  assert.equal(a.onBeforeRender, hook); assert.ok(!Object.hasOwn(b, 'onBeforeRender'));
  assert.throws(() => createTraced(source, objects, built.scene, camera, {facets: 3, empty: new Color(0)}), /power of two/);
  traced.dispose(); built.dispose();
});

test('what a ray goes through is drawn by the rays of a page: what draws it otherwise is hidden, and the pixels without a surface are drawn too', () => {
  const nodes = [{id: 'a', primitive: {kind: 'box'}}], sign = {id: 'sign', kind: 'billboards', icon: 'disc'}, said = {id: 'said', kind: 'billboards', text: 'A'}, view = {getCurrentViewport: into => into.set(0, 0, 4, 4)};
  const worn = effects => {
    const source = {version: '2', nodes, effects}, built = buildSceneV2(source), {scene, camera, objects} = built, traced = createTraced(source, objects, scene, camera, {effects: built.effects, empty: new Color(0)}), before = [...scene.children], shown = () => built.effects.traced.map(object => object.visible);
    built.effects.update(0, camera); traced.update();
    assert.deepEqual(shown(), [true]);
    traced.wear();
    const added = scene.children.filter(object => !before.includes(object)), during = shown(), letters = built.effects.object.children.filter(object => object.isMesh && object.visible).length;
    for (const object of added) { traced.material.uniforms.raOnly.value = 7; object.onBeforeRender(view, scene, camera, object.geometry, traced.material); }
    const only = traced.material.uniforms.raOnly.value, own = added.every(object => object.material === traced.material && object.renderOrder === Infinity);
    traced.bare();
    assert.deepEqual([scene.children, shown()], [before, [true]]);
    traced.dispose(); built.dispose();
    return {added: added.length, own, only, during, letters, layered: traced.material.defines.RA_LAYERS};
  };
  assert.deepEqual(worn([sign]), {added: 1, own: true, only: -1, during: [false], letters: 0, layered: 1});
  // Letters stay with the page, and by themselves they ask nothing of a ray.
  assert.deepEqual(worn([sign, said]), {added: 1, own: true, only: -1, during: [false], letters: 1, layered: 1});
  assert.deepEqual(worn([said]), {added: 0, own: true, only: 0, during: [true], letters: 1, layered: undefined});
});

test('the shaders are whole: what is told is asked, and the skies are those of the page', () => {
  for (const [name, text] of Object.entries({RAYS, EFFECTS, HEAD, AROUND, VIEW, MAPS, DAY, SLOPE})) {
    assert.ok(!text.includes('${') && !text.includes('`'), name);
    const balance = (open, close) => text.split(open).length - text.split(close).length;
    assert.deepEqual([balance('{', '}'), balance('(', ')')], [0, 0], name);
  }
  const asked = [...(RAYS + SCREEN + VIEW + AROUND).matchAll(/uniform (?:highp )?\w+ ([^;]+);/g)].flatMap(([, names]) => names.split(',').map(name => name.trim().replace(/\[.*$/, ''))), told = ['raData', 'raMeshes', 'raPatterns', 'raBitmaps', 'raBitmapInfo', 'raFrom', 'raClear', 'raMany', 'raShade', 'raPlaces', 'raEmpty', 'raRight', 'raUp', 'raFront', 'raEven', 'raLit', 'raFogColour', 'raFogBy', 'raView', 'raClip', 'raEye', 'raSamples', 'fnTone', 'fnExposure', 'raSky', 'raSkyLast', 'raOver', 'raMoment'];
  assert.deepEqual([...asked].sort(), [...told].sort());
  for (const sky of [{mode: 'gradient', zenith: '#fff'}, {mode: 'procedural'}]) { const mesh = createSky(skyOf(sky)), text = sky.mode === 'gradient' ? SLOPE : DAY; assert.ok(mesh.material.fragmentShader.includes(text)); for (const name of Object.keys(mesh.material.uniforms).filter(name => name.startsWith('sky'))) assert.ok(text.includes(name), name); mesh.geometry.dispose(); mesh.material.dispose(); }
});

test('resolved water packs the same phases and bound as the rasterised mesh', () => {
  const effects = [{id: 'lake', kind: 'water'}];
  const {built, rays, texel, update, close} = written({nodes: [{id: 'rock', primitive: {kind: 'box'}}], effects});
  for (const time of [0, 4.7, 1.05]) {
    built.effects.update(time, built.camera);
    update();
    const part = texel(rays.set.raOver.value[0])[0];
    const waves = [];
    built.effects.layers({sea(matrix, info) { waves.push(...info.waves); }});
    assert.equal(waves.length, 8);
    for (let i = 0; i < 3; i++) near([6, 7, 8, 9].map(k => texel(part + k)[i]), waves[i]);
    for (let i = 3; i < 8; i++) near(texel(part + 11 + i), waves[i]);
    near([texel(part + 10)[3]], [waves.slice(3).reduce((s, w) => s + Math.abs(w[2]), 0)]);
  }
  close();
});
