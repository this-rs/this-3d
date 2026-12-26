// A figure that is replaced while it moves: it goes on at the same moment of the same clip, whoever plays it, held to one that
// nobody touched and to the formula of its skin; and what would not stand the same way is refused before it is decoded.
import {deepEqual, equal, ok, rejects, throws} from 'node:assert/strict';
import {createHash} from 'node:crypto';
import test from 'node:test';
import {Vector3} from 'three';
import {createAssetAnimator} from '@this-rs/3d/asset-animation';
import {createAssetRevisions} from '@this-rs/3d/asset-revisions';
import {POSITION_MORPH_PROFILE, createAssetCatalog} from '@this-rs/3d/assets';
import {loadAssetGlb} from '@this-rs/3d/assets/three';
import {cookFigureGlb} from '@this-rs/3d/figure-asset';
import {advanceGraph, initialGraphState} from '@this-rs/3d/pose-graph';
import {bindPose} from '@this-rs/3d/pose-three';
import {buildSceneV2WithAssets} from '@this-rs/3d/scene-v2';
import {createWorld} from '@this-rs/3d/world';
import {readGlb, writeGlb} from '../authoring/glb-file.js';
import {CLIPS, RIG, bendAt, moved, tubeOf} from '../support/bent-tube.mjs';

const turn = angle => [0, 0, Math.sin(angle / 2), Math.cos(angle / 2)];
/** A slower one to fade to, that leaves the shape alone and leans the whole. */
const clips = {...CLIPS, sway: {length: 90, loop: true, keys: [0, 30, 60, 90].map(tick => ({tick, pose: {base: {rotation: turn([0, .3, -.2, 0][tick / 30])}, tip: {rotation: turn([0, -.5, .6, 0][tick / 30])}}}))}};
const cook = rows => cookFigureGlb({mesh: tubeOf(rows)}, {rig: RIG, clips, name: 'tube'}).bytes, COARSE = cook(8), FINE = cook(32), OTHER = cook(20);
const catalogOf = tube => createAssetCatalog([{id: 'tube', bytes: tube, sha256: createHash('sha256').update(tube).digest('hex'), license: 'CC0-1.0', provenance: 'figure-revisions.test.mjs'}], {}, POSITION_MORPH_PROFILE);
const NODES = ['walker', 'late', 'graph', 'posed'], scene = {version: '2', nodes: [{id: 'floor', position: [0, -.1, 0], primitive: {kind: 'box', width: 8, height: .2, depth: 8}}, ...NODES.map((id, k) => ({id, asset: 'tube', position: [k - 1.5, 2, 0], castsShadow: true}))]};
const simulation = {bodies: [{id: 'floor', mode: 'fixed', shape: {kind: 'box', halfExtents: [4, .1, 4]}}, {id: 'walker', mode: 'dynamic', shape: {kind: 'box', halfExtents: [.1, .4, .1]}}]};
const GRAPH = {states: {bend: {clip: 'bend'}, sway: {clip: 'sway'}}, initial: 'bend', transitions: [{from: 'bend', to: 'sway', afterTicks: 35, ticks: 30}]};

/** Four of it: two by clips, out of step and one of them fading; one by a graph; one that the host poses. */
async function stage() {
  const catalog = await catalogOf(COARSE), built = await buildSceneV2WithAssets(scene, {assetCatalog: catalog}), of = id => built.assets.get(id);
  const by = id => createAssetAnimator(of(id).root, of(id).clips, {approvedNames: ['bend', 'sway']}), walker = by('walker'), late = by('late');
  const graph = createAssetAnimator(of('graph').root, of('graph').clips, {approvedNames: ['bend', 'sway'], graph: {...GRAPH, clips: {bend: {loop: true}, sway: {loop: true}}}}), posed = bindPose(of('posed').root, ['tip']);
  walker.play('bend', {atTick: 0, loop: true}); late.play('sway', {atTick: 7, speed: 1.5, loop: true});
  let state = initialGraphState(graph.graph);
  return {
    built, catalog, animators: {walker, late, graph, posed},
    tick(tick) {
      if (tick === 40) walker.crossfade('sway', {atTick: 40, fadeTicks: 24, loop: true});
      if (tick) state = advanceGraph(graph.graph, state, {});
      walker.sample(tick); late.sample(tick); graph.sample(state, {});
      posed.apply({tip: {rotation: turn(tick / 50)}}, {swell: Math.min(1, tick / 100)});
    },
  };
}
/** Where all that moves is: each bone below its node, and what each shape weighs. */
function standing({built}) {
  return Object.fromEntries(NODES.map(id => {
    const bones = {}, weights = new Set(), {root} = built.assets.get(id);
    root.updateMatrixWorld(true);
    root.traverse(node => { if (node.isBone) bones[node.name] = node.matrixWorld.toArray(); if (node.morphTargetInfluences) weights.add(node.morphTargetInfluences.join()); });
    return [id, {bones, weights: [...weights]}];
  }));
}
/** How far the surface of one is, at the most, from where the formula has it. */
function wrong({built}, id, pose) {
  let worst = 0, count = 0;
  built.assets.get(id).root.traverse(mesh => {
    if (!mesh.isSkinnedMesh) return;
    mesh.updateMatrixWorld(true); mesh.skeleton.update();
    for (let k = 0; k < mesh.geometry.attributes.position.count; k++, count++) {
      const rest = Array.from(mesh.geometry.attributes.position.array.subarray(3 * k, 3 * k + 3)), at = mesh.getVertexPosition(k, new Vector3()), [x, y, z] = moved(rest, pose);
      worst = Math.max(worst, Math.hypot(at.x - x, at.y - y, at.z - z));
    }
  });
  return {worst, count};
}

test('replaced between two ticks, a figure goes on where it was, whoever moves it; undone, it is the one of before and goes on still', async () => {
  const live = await stage(), control = await stage(), first = new Map([...live.built.assets].map(([id, {root}]) => [id, root]));
  const view = createAssetRevisions(live.built, scene, {assetCatalog: live.catalog, animators: live.animators}), world = await createWorld({format: 'this.world/1', scene, simulation}, {assetCatalog: live.catalog}), alone = await createWorld({format: 'this.world/1', scene, simulation}, {assetCatalog: live.catalog});
  const fine = await catalogOf(FINE), other = await catalogOf(OTHER), triangles = () => { let n = 0; live.built.assets.get('walker').root.traverse(({geometry}) => { n += (geometry?.index.count ?? 0) / 3; }); return n; };
  for (let tick = 0; tick <= 140; tick++) {
    if (tick) { world.step(); alone.step(); }
    live.tick(tick); control.tick(tick);
    // In the middle of a turn, in the middle of a fade, and back at the very next tick.
    if ([20, 50, 90].includes(tick)) {
      const before = standing(live);
      await view.stage(tick === 50 ? other : fine);
      deepEqual(standing(live), before, 'it moves nothing');
      const checkpoint = JSON.stringify(world.checkpoint()); view.commit(world.tick);
      deepEqual(standing(live), before, 'the other one stands as it did, before anything is sampled'); equal(JSON.stringify(world.checkpoint()), checkpoint);
      deepEqual([triangles(), live.built.assets.get('walker').clips.map(({name}) => name)], [tick === 50 ? 640 : 1024, ['bend', 'sway']]);
    }
    if (tick === 91) { const before = standing(live), shown = live.built.assets.get('late').root; view.undo(world.tick); deepEqual(standing(live), before); equal(triangles(), 640); ok(live.built.assets.get('late').root !== shown); }
    deepEqual(standing(live), standing(control), 'tick ' + tick);
    if (tick === 20 || tick === 35) { const {worst, count} = wrong(live, 'walker', bendAt(tick)); ok(count > 500 && worst < 1e-7, `${worst} over ${count}`); }
  }
  deepEqual([world.checkpoint(), world.journal?.()], [alone.checkpoint(), alone.journal?.()]);
  // A generation that is given back is that of before, bones and all, and a stop leaves it at rest as it always did.
  live.animators.walker.stop(); live.animators.graph.stop();
  let tip; live.built.assets.get('walker').root.traverse(node => { if (node.name === 'tip') tip = node; });
  deepEqual(tip.quaternion.toArray().map(v => v + 0), [0, 0, 0, 1]); ok(first.size === 4);
  view.dispose(); live.built.dispose(); control.built.dispose(); world.dispose(); alone.dispose();
});

/** A file with its document, or its numbers, changed by hand. */
function edited(bytes, change) {
  const {json, binary} = readGlb(bytes, message => { throw new Error(message); }), copy = binary.slice(), floats = index => { const {bufferView, count, type} = json.accessors[index]; return new Float32Array(copy.buffer, json.bufferViews[bufferView].byteOffset, count * {SCALAR: 1, VEC3: 3, VEC4: 4}[type]); };
  change(json, floats);
  return writeGlb(json, copy);
}
const clip = (json, name) => json.animations.find(animation => animation.name === name), track = (json, name, node, path) => { const {channels, samplers} = clip(json, name); return samplers[channels.find(({target}) => json.nodes[target.node].name === node && target.path === path).sampler]; };

test('what would not stand the same way is refused by name before it is decoded, and nothing has moved', async () => {
  const live = await stage(), decodes = [], load = (catalog, id) => { decodes.push(id); return loadAssetGlb(catalog, id); }, view = createAssetRevisions(live.built, scene, {assetCatalog: live.catalog, animators: live.animators, load});
  live.tick(12);
  const before = standing(live), roots = [...live.built.assets.values()].map(({root}) => root);
  for (const [reason, change] of [
    [/no bone is called tip/, json => { json.nodes[1].name = 'top'; }],
    [/tip hangs from nothing, not from base/, json => { delete json.nodes[0].children; json.scenes[0].nodes.push(1); }],
    [/tip does not rest where it did/, json => { json.nodes[1].translation = [0, .401, 0]; }],
    [/no clip is called sway/, json => { clip(json, 'sway').name = 'swing'; }],
    [/clip bend lasts 1\.5 s, not 1/, (json, floats) => { floats(track(json, 'bend', 'tip', 'rotation').input).forEach((v, k, list) => { list[k] = 1.5 * v; }); const {input} = track(json, 'bend', 'tip', 'rotation'); json.accessors[input].max = [1.5]; }],
    [/clip bend has tip\.rotation elsewhere at 0\.4\d* s/, (json, floats) => { floats(track(json, 'bend', 'tip', 'rotation').output).set(turn(.3), 4 * 25); }],
    [/clip bend has tube\.swell elsewhere/, (json, floats) => { floats(track(json, 'bend', 'tube', 'weights').output)[3] += .001; }],
    [/clip sway does not move base\.rotation/, json => { const {channels} = clip(json, 'sway'); channels.splice(0, 1); }],
    [/clip bend moves base\.rotation, which it did not/, json => { const {channels} = clip(json, 'bend'); channels.push({sampler: channels.find(({target}) => target.path === 'rotation').sampler, target: {node: 0, path: 'rotation'}}); }],
  ]) await rejects(catalogOf(edited(FINE, change)).then(next => view.stage(next)), reason);
  deepEqual([decodes, standing(live)], [[], before]); ok([...live.built.assets.values()].every(({root}, k) => root === roots[k])); throws(() => view.commit(12), /nothing staged/);
  // What rounds a number and what writes a turn as its opposite is no other clip; a bone and a clip more are no less.
  const again = await catalogOf(edited(FINE, (json, floats) => {
    const turns = floats(track(json, 'sway', 'tip', 'rotation').output); turns.forEach((v, k) => { turns[k] = -v * (1 + 1e-7); });
    json.nodes.push({name: 'horn', translation: [0, .2, 0]}); json.nodes[1].children = [json.nodes.length - 1]; json.animations.push({...structuredClone(clip(json, 'bend')), name: 'bend-again'});
  }));
  await view.stage(again); view.commit(12);
  const near = (a, b) => Object.entries(a.bones).every(([name, matrix]) => matrix.every((v, k) => Math.abs(v - b.bones[name][k]) < 1e-6));
  for (let tick = 12; tick < 40; tick++) { live.tick(tick); }
  const control = await stage(); for (let tick = 12; tick < 40; tick++) control.tick(tick);
  for (const id of ['walker', 'late', 'posed']) ok(near(standing(control)[id], standing(live)[id]), id);
  equal(decodes.length, 4);
});

test('who moves a node has to be told, and what stands still by itself keeps the pose that it was given', async () => {
  const fine = await catalogOf(FINE), live = await stage(), {walker, late, graph, posed} = live.animators, open = animators => createAssetRevisions(live.built, scene, {assetCatalog: live.catalog, animators});
  await rejects(open({walker, late, graph}).stage(fine), /animated asset tube: say in animators who moves node posed, or null where nobody does/);
  throws(() => open({floor: null}), /floor shows no asset/); throws(() => open({walker: {sample() {}}}), /the animator of walker cannot play on another root/); throws(() => open(null), /go by the ids/);
  live.tick(33);
  const before = standing(live), view = open(new Map(Object.entries({walker, late, graph, posed: null})));
  await view.stage(fine); view.commit(33);
  deepEqual(standing(live), before);
  // Nobody was told of the last one: its host still holds the one that is gone.
  posed.apply({tip: {rotation: turn(1)}}); deepEqual(standing(live).posed, before.posed);
  // One that fails halfway is given back whole, and the animators are where they were.
  const failing = createAssetRevisions(live.built, scene, {assetCatalog: fine, animators: {walker, late, graph, posed: null}, load: async (catalog, id) => { const loaded = await loadAssetGlb(catalog, id); loaded.animations = loaded.animations.slice(1); return loaded; }});
  await rejects(failing.stage(live.catalog), /Missing or invalid approved clip: bend/);
  live.tick(34); const control = await stage(); control.tick(33); control.tick(34);
  for (const id of ['walker', 'late']) deepEqual(standing(live)[id], standing(control)[id]);
});

test('one animator plays a figure from level to level, back and forth, and knows only what it prepared itself', async () => {
  const levels = await Promise.all([COARSE, OTHER, FINE].map(async bytes => { const {scene: root, animations} = await loadAssetGlb(await catalogOf(bytes), 'tube'); return {root, animations}; })), [{root, animations}] = levels, play = (at = levels[0]) => createAssetAnimator(at.root, at.animations, {approvedNames: ['bend', 'sway']}), animator = play(), other = play();
  const told = at => { const all = []; at.traverse(node => { if (node.isBone) all.push(node.quaternion.toArray(), node.position.toArray()); if (node.morphTargetInfluences) all.push([...node.morphTargetInfluences]); }); return JSON.stringify([...new Set(all.map(row => row.join()))]); };
  const prepared = levels.slice(1).map(level => animator.prepare(level.root, level.animations));
  animator.play('bend', {atTick: 3, loop: true}); animator.sample(20);
  const home = animator.moveTo(prepared[1]); equal(told(levels[2].root), told(root), 'it stands as the one that it leaves');
  animator.crossfade('sway', {atTick: 30, fadeTicks: 10}); animator.sample(34); animator.moveTo(prepared[0]); animator.sample(36); animator.moveTo(prepared[1]); animator.moveTo(prepared[0]); animator.moveTo(home);
  deepEqual(animator.sample(37), {name: 'sway', time: 7 / 60, active: true, finished: false, transition: {from: 'bend', progress: .7}});
  const here = told(root), alone = await loadAssetGlb(await catalogOf(COARSE), 'tube'), plain = createAssetAnimator(alone.scene, alone.animations, {approvedNames: ['bend', 'sway']});
  plain.play('bend', {atTick: 3, loop: true}); plain.sample(20); plain.crossfade('sway', {atTick: 30, fadeTicks: 10}); plain.sample(37); equal(told(alone.scene), here);
  equal(animator.moveTo(home), home, 'where it already is');
  throws(() => other.moveTo(prepared[0]), /moves to what it prepared/); throws(() => animator.moveTo({}), /moves to what it prepared/);
  const longer = {root: levels[2].root, animations: levels[2].animations.map(clip => clip.clone())}; longer.animations[0].tracks[0].times = longer.animations[0].tracks[0].times.map(v => 1.2 * v); longer.animations[0].duration = longer.animations[0].tracks[0].times.at(-1);
  throws(() => animator.prepare(longer.root, longer.animations), /clip \w+ lasts 1\.2/); throws(() => animator.prepare(levels[2].root, []), /Missing or invalid approved clip/);
  const elsewhere = levels[2].animations.map(clip => clip.clone()); elsewhere[0].tracks[0].values = elsewhere[0].tracks[0].values.map((v, k) => k === 4 * 10 + 3 ? v + .01 : v);
  throws(() => animator.prepare(levels[2].root, elsewhere), /elsewhere at tick 10/);
});

test('a level of a figure that moves is one that moves as it does, or its catalogue is refused', async () => {
  const row = (id, bytes, more = {}) => ({id, bytes, sha256: createHash('sha256').update(bytes).digest('hex'), license: 'CC0-1.0', provenance: 'figure-revisions.test.mjs', ...more}), from = asset => ({lod: {levels: [{asset, from: 6}]}});
  const open = far => createAssetCatalog([row('tube', FINE, from('far')), row('far', far)], {}, POSITION_MORPH_PROFILE), {sway, ...one} = clips, coarse = (rig, clips) => cookFigureGlb({mesh: tubeOf(8)}, {rig, clips, name: 'tube'}).bytes;
  equal((await open(COARSE)).metadata('tube').lod.levels[0].asset, 'far');
  await rejects(open(coarse(RIG, one)), /levels of tube: far does not move as it does: no clip is called sway/);
  await rejects(open(coarse(RIG, {...one, sway: {...sway, length: 80, keys: sway.keys.map(({tick, pose}) => ({tick: Math.min(tick, 80), pose}))}})), /far does not move as it does: clip sway lasts/);
  await rejects(open(coarse({...RIG, bones: RIG.bones.map(({rest, ...bone}) => ({...bone, rest: {...rest, position: rest.position.map(v => bone.parent ? 1.01 * v : v)}}))}, clips)), /far does not move as it does: \w+ does not rest where it did/);
});
