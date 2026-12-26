import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {BoxGeometry, BufferGeometry, CapsuleGeometry, CylinderGeometry, DirectionalLight, Float32BufferAttribute, Mesh, MeshPhysicalMaterial, MeshStandardMaterial, Scene, ShaderChunk, ShaderLib, SphereGeometry} from 'three';
import {gathered, keeps, LIQUID, roughFace} from '../examples/liquid-light/laws.mjs';
import {scenesText, scenesUrl, tracerUrl} from '../examples/liquid-light/generate.mjs';
import {whole} from '../examples/liquid-light/scenes.mjs';
import {filmTransmission, filmVolumeMesh, fresnelReflectance} from '../presentation/film-scene.js';
import {createCaustics} from '../src/caustics.js';
import {createClearBodies, flatFaces} from '../src/clear-bodies.js';
import {clearOf, evenly} from '../src/clear-light.js';
import {solidOf} from '../src/clear-solids.js';
import {validateSceneV2} from '../src/scene-schema.js';
import {mountSceneV2} from '../src/scene-v2.js';
import {castShadows} from '../src/shade.js';

const near = (actual, expected, tolerance, label = 'value') => assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: ${actual} is not within ${tolerance} of ${expected}`);
const cosine = degrees => Math.cos(degrees * Math.PI / 180);

test('the facets that a pixel looks through are spread evenly, and are the ones the tracer takes', () => {
  // The first points of the set in crates/optics/src/facets.rs, in parts of 2³².
  assert.deepEqual([...evenly(4)].map(v => v / 2 ** 32), [0, 0, 0, 0, .5, .5, .5, .5, .25, .75, .75, .75, .75, .25, .25, .25]);
  for (const [count, side] of [[16, 4], [64, 8]]) {
    const points = evenly(count), face = new Set(), other = new Set(), halves = new Array(16).fill(0);
    for (let k = 0; k < count; k++) {
      const [a, b, c, d] = [0, 1, 2, 3].map(at => points[4 * k + at] / 2 ** 32);
      face.add(Math.floor(a * side) * side + Math.floor(b * side));
      other.add(Math.floor(c * side) * side + Math.floor(d * side));
      halves[[a, b, c, d].reduce((sum, v) => 2 * sum + (v >= .5), 0)]++;
    }
    assert.deepEqual([face.size, other.size], [count, count], 'one in each square of either face');
    assert.ok(halves.every(n => n === count / 16), 'and as many for each way to take half of both: ' + halves);
  }
});

test('a flat face is found where there is one: the two of a film, the six of a box, none of a ball', () => {
  const film = filmVolumeMesh({nx: 12, ny: 8, dx: .01, dy: .01, thickness: Array.from({length: 96}, (_, c) => 2e-3 + 2e-4 * Math.sin(c))}, {normals: true});
  const geometry = new BufferGeometry().setAttribute('position', new Float32BufferAttribute(film.positions, 3)).setIndex(film.indices);
  const sheet = flatFaces(geometry), up = sheet.find(({normal}) => normal.y > .9), down = sheet.find(({normal}) => normal.y < -.9);
  for (const face of [up, down]) near(face.area, .11 * .07, 1e-5, 'area');
  near(up.centre.y, 2e-3, 1e-4, 'height of the top'); near(down.centre.y, 0, 1e-9, 'height of the bottom');
  assert.ok(up.area + down.area > .9 * sheet.whole, 'they hold nearly all of it');
  const box = flatFaces(new BoxGeometry(2, 1, .5));
  assert.equal(box.length, 6);
  near(box.whole, 2 * (2 + 1 + .5), 1e-6, 'whole area');
  for (const {normal, centre, strays} of box) { near(normal.length(), 1, 1e-6); near(centre.dot(normal), [1, .5, .25][[normal.x, normal.y, normal.z].findIndex(v => Math.abs(v) > .9)], 1e-6, 'its place'); assert.ok(strays < 1e-6); }
  assert.equal(flatFaces(new SphereGeometry(1, 48, 32)).length, 0, 'a ball strays from any plane');
  assert.throws(() => flatFaces({}), TypeError);
});

test('a solid is known by the geometry that Three made it with, and no longer once its points were moved or a part is missing', () => {
  assert.deepEqual([new BoxGeometry(2, 1, .5), new SphereGeometry(.7, 24, 16), new CylinderGeometry(.5, .5, 1.2, 24), new CapsuleGeometry(.4, 1, 8, 24)].map(solidOf),
    [{name: 'CB_BOX', half: [1, .5, .25]}, {name: 'CB_BALL', half: [.7, .7, .7]}, {name: 'CB_ROD', half: [.5, .6, .5]}, {name: 'CB_CAPSULE', half: [.4, .5, .4]}]);
  const without = [new CylinderGeometry(.5, .4, 1), new CylinderGeometry(.5, .5, 1, 24, 1, true), new CylinderGeometry(.5, .5, 1, 24, 1, false, 0, Math.PI), new SphereGeometry(1, 24, 16, 0, Math.PI), new SphereGeometry(1, 24, 16, 0, 2 * Math.PI, 0, 1), new BoxGeometry(0, 1, 1),
    new BoxGeometry(1, 1, 1).translate(.1, 0, 0), new BoxGeometry(1, 1, 1).scale(1, 1.01, 1), new SphereGeometry(1, 24, 16).scale(.8, 1, 1), new CapsuleGeometry(.4, 1).rotateX(1), new BufferGeometry().copy(new BoxGeometry(1, 1, 1))];
  for (const geometry of without) assert.equal(solidOf(geometry), null, geometry.type);
  // A box that is finer cut, or turned by its mesh, is the same body.
  assert.deepEqual(solidOf(new BoxGeometry(1, 2, 3, 4, 4, 4)).half, [.5, 1, 1.5]);
});

test('the law of a rough face is that of a smooth one when it is smooth, and loses nothing when it is not', () => {
  const clear = {...LIQUID, attenuationColor: [1, 1, 1]};
  for (const incidence of [0, 50]) {
    const depth = 4e-3, one = filmTransmission({thickness: depth, cosIncidence: cosine(incidence), ...LIQUID, attenuationColor: [...LIQUID.attenuationColor]});
    const smooth = roughFace({roughness: .04, incidence, depth, steps: 600});
    smooth.all.forEach((value, c) => near(value, (1 - one.reflectance) * one.crossing[c], 2e-4, `channel ${c} at ${incidence}°`));
    // The light comes from where Snell's law says, and nowhere else.
    const shift = depth * Math.sqrt(1 / one.cosRefracted ** 2 - 1);
    near(smooth.before(shift - 4e-5)[1], 0, .02 * smooth.all[1]); near(smooth.before(shift + 4e-5)[1], smooth.all[1], .02 * smooth.all[1]);
    // Rough, what comes up is what the facets do not send back: their own Fresnel terms, summed apart.
    const rough = roughFace({roughness: .5, incidence, depth, liquid: clear, steps: 600});
    assert.ok(rough.all[0] < 1 && rough.all[0] > .9, String(rough.all));
    assert.ok(rough.before(shift)[0] > .3 * rough.all[0] && rough.before(shift)[0] < .7 * rough.all[0], 'spread on both sides');
  }
});

test('the law of a wavy film gathers no more light than there is, and is that of a flat one when it is flat', () => {
  const wave = {deep: 6e-3, amplitude: 5e-4, length: .06}, takes = keeps(LIQUID);
  for (const slant of [0, 25]) {
    const flat = gathered({...wave, amplitude: 0, high: .1, slant}), reflectance = fresnelReflectance(cosine(slant), 1, LIQUID.ior), way = wave.deep / Math.sqrt(1 - (Math.sin(slant * Math.PI / 180) / LIQUID.ior) ** 2);
    flat(.12).forEach((value, c) => near(value, (1 - reflectance) ** 2 * Math.exp(-takes[c] * way) * cosine(slant), 1e-9, `flat, channel ${c} at ${slant}°`));
  }
  for (const high of [null, .1, .3]) {
    // Over one wave of the floor, as much light as one wave of the film lets through.
    const law = gathered({...wave, high}), steps = 1200;
    let floor = 0, film = 0;
    for (let k = 0; k < steps; k++) {
      const x = .06 + (k + .5) / steps * wave.length, turn = 2 * Math.PI / wave.length, thick = wave.deep + wave.amplitude * Math.cos(turn * x), slope = -wave.amplitude * turn * Math.sin(turn * x);
      floor += law(x)[1] / steps;
      const lean = 1 / Math.hypot(slope, 1), bent = Math.sqrt(1 - (1 - lean * lean) / LIQUID.ior ** 2), turned = Math.acos(lean) - Math.acos(bent);
      const kept = (1 - fresnelReflectance(lean, 1, LIQUID.ior)) * (high === null ? 1 : 1 - fresnelReflectance(Math.cos(turned), LIQUID.ior, 1));
      film += kept * Math.exp(-takes[1] * thick / Math.cos(turned)) / steps;
    }
    near(floor / film, 1, 2e-3, `at ${high} m`);
  }
});

test('the stored frames are what the generator writes, and the tracer drew them as the laws say', () => {
  const text = readFileSync(scenesUrl, 'utf8');
  assert.ok(text === scenesText(), 'liquid-light-scenes.json is stale: node web/examples/liquid-light/generate.mjs');
  const doc = JSON.parse(text), tracer = JSON.parse(readFileSync(tracerUrl, 'utf8')), frames = whole(doc);
  assert.deepEqual(tracer.frames.map(({name}) => name), frames.map(({name}) => name));
  assert.equal(tracer.colourUnit, doc.colourUnit);
  let held = 0;
  for (const [k, frame] of frames.entries()) {
    validateSceneV2(frame.scene);
    const {ids, colour} = tracer.frames[k], count = frame.width * frame.height;
    assert.deepEqual([ids.length, colour.length], [2 * count, 12 * count], frame.name);
    if (frame.kind !== 'gathered') continue;
    const level = frame.columns.reduce((sum, told) => sum + told[1], 0) / frame.width;
    frame.columns.forEach((told, x) => told.forEach((value, c) => {
      if (told[1] > 3 * level) return;
      near(parseInt(colour.slice(4 * (3 * x + c), 4 * (3 * x + c) + 4), 16) * tracer.colourUnit / frame.veil[c] / value, 1, frame.name === 'gathered-past' ? .06 : .02, `${frame.name}, column ${x}`);
      held++;
    }));
  }
  assert.ok(held > 1500);
});

test('a lamp is told to gather, true or not, and only one that casts shadows', () => {
  const scene = (shadow, more = {}) => ({version: '2', nodes: [{id: 'a', primitive: {kind: 'sphere'}}], lights: [{kind: 'directional', direction: [0, -1, 0], castsShadow: true, ...more, shadow}]});
  validateSceneV2(scene({caustics: true})); validateSceneV2(scene({caustics: false, mapSize: 2048}));
  assert.throws(() => validateSceneV2(scene({caustics: 1})), /caustics/);
  assert.throws(() => validateSceneV2(scene({caustics: true}, {castsShadow: false})), /shadow/);
});

test('what is asked of a mount or of a body that is not clear is refused, and Three still has the pieces that are replaced', () => {
  const canvas = {addEventListener() {}, removeEventListener() {}}, scene = {version: '2', nodes: [{id: 'a', primitive: {kind: 'sphere'}}]};
  assert.throws(() => mountSceneV2(canvas, scene, {light: 'drawn'}), /light/);
  assert.throws(() => createClearBodies({}, {}, {}, []), TypeError);
  assert.throws(() => createCaustics({}, {}, {}, []), TypeError);
  const physical = ShaderLib.physical;
  for (const piece of ['#include <common>', '#include <project_vertex>']) assert.ok(physical.vertexShader.includes(piece), piece);
  for (const piece of ['#include <common>', '#include <lights_physical_pars_fragment>', '#include <transmission_fragment>', '#include <lights_fragment_begin>']) assert.ok(physical.fragmentShader.includes(piece), piece);
  assert.ok(ShaderChunk.lights_fragment_begin.includes('directLight.color *= ( directLight.visible && receiveShadow ) ? getShadow( directionalShadowMap[ i ]'));
  // Beer-Lambert as an exponent for each metre; a body that takes nothing has none.
  const glass = new MeshPhysicalMaterial({transmission: 1, ior: 1.4, attenuationDistance: .5});
  glass.attenuationColor.setRGB(.5, .25, 1);
  const {keeps: taken, ior} = clearOf(glass);
  assert.deepEqual([ior, ...taken.toArray().map(v => Number(v.toFixed(12)))], [1.4, ...[2 * Math.LN2, 4 * Math.LN2, 0].map(v => Number(v.toFixed(12)))]);
  assert.deepEqual(clearOf(new MeshPhysicalMaterial({transmission: 1})).keeps.toArray(), [0, 0, 0]);
});

test('a graphics processor that draws no half floats is refused by name, before anything of the scene is touched', () => {
  const only = (...there) => ({isWebGLRenderer: true, extensions: {has: name => there.includes(name)}}), scene = new Scene(), lamp = new DirectionalLight(), floor = Object.assign(new Mesh(new BoxGeometry(), new MeshStandardMaterial()), {receiveShadow: true});
  const glass = Object.assign(new Mesh(new SphereGeometry(.5), new MeshPhysicalMaterial({transmission: 1})), {castShadow: true}), {onBeforeCompile, customProgramCacheKey, version} = floor.material; scene.add(lamp, glass, floor);
  assert.throws(() => createCaustics(only('WEBGL_lose_context'), scene, lamp, [glass]), {name: 'TypeError', message: /draws no half floats.*shadow\.caustics/});
  assert.ok(glass.castShadow); assert.deepEqual([floor.material.onBeforeCompile, floor.material.customProgramCacheKey, floor.material.version], [onBeforeCompile, customProgramCacheKey, version]);
  for (const name of ['EXT_color_buffer_float', 'EXT_color_buffer_half_float']) { const caustics = createCaustics(only(name), scene, lamp, [glass]); assert.equal(glass.castShadow, false); caustics.dispose(); assert.ok(glass.castShadow, name); }
});

test('what comes into a scene later is lit by what glass gathers too, once, and has its own program back when it leaves', () => {
  const renderer = {isWebGLRenderer: true, extensions: {has: () => true}, shadowMap: {autoUpdate: true}, autoClear: true, clippingPlanes: [], getRenderTarget: () => null, getActiveCubeFace: () => 0, getActiveMipmapLevel: () => 0,
    getClearColor: color => color, getClearAlpha: () => 1, setRenderTarget() {}, setClearColor() {}, clear() {}, render() {}};
  const scene = new Scene(), lamp = new DirectionalLight(), glass = new Mesh(new SphereGeometry(.5), new MeshPhysicalMaterial({transmission: 1, ior: 1.5}));
  const body = (material = new MeshStandardMaterial()) => Object.assign(new Mesh(new BoxGeometry(), material), {receiveShadow: true, castShadow: true}), lit = ({material}) => material.customProgramCacheKey().endsWith('/caustics');
  const floor = body(), own = floor.material.onBeforeCompile;
  lamp.position.set(1, 3, 0); scene.add(lamp, lamp.target, glass, floor);
  // As a scene does it: the shadows first.
  castShadows(scene, {userData: {soft: false}}, 4);
  const shaded = floor.material.onBeforeCompile, caustics = createCaustics(renderer, scene, lamp, [glass]);
  assert.ok(lit(floor) && !lit(glass));
  caustics.update();
  // Another revision of something: one mesh that has a material of its own, one that wears that of the floor.
  const late = body(), same = body(floor.material);
  scene.add(late, same);
  for (const root of [late, same]) castShadows(root, {userData: {soft: false}}, 4);
  assert.ok(!lit(late)); caustics.update(); assert.ok(lit(late) && lit(same));
  // The program of either is changed once by each, however many times the scene has changed.
  for (const {material} of [late, same]) {
    const shader = {uniforms: {}, vertexShader: ShaderLib.physical.vertexShader, fragmentShader: ShaderLib.physical.fragmentShader};
    material.onBeforeCompile(shader);
    for (const name of ['float getShadowOfThree(', 'cbFromLamp(cbWorld)']) assert.equal(shader.fragmentShader.split(name).length, 2, name);
  }
  // One that leaves is as it was, one that comes back is lit again, and so is what is given another material.
  const dressed = late.material.onBeforeCompile;
  scene.remove(late); caustics.update(); assert.ok(!lit(late) && lit(floor) && late.material.onBeforeCompile !== dressed);
  scene.add(late); caustics.update(); assert.ok(lit(late));
  const before = late.material; late.material = new MeshStandardMaterial(); caustics.update(); assert.ok(lit(late) && !before.customProgramCacheKey().endsWith('/caustics'));
  caustics.dispose();
  assert.ok(floor.material.onBeforeCompile === shaded && shaded !== own && ![floor, late, same].some(lit));
});
