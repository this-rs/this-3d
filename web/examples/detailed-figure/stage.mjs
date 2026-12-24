// A world that runs, a figure that stands in it four times by reference, and what puts another revision of it in their place
// between two ticks. Nothing here edits: finished assets come from the workshop.
import {Group} from 'three';
import {createGpuTimer} from '../../authoring/world-profile.js';
import {createAssetRevisions} from '../../presentation/asset-revisions.js';
import {createAssetCatalog} from '../../src/asset-catalog.js';
import {createAssetLod} from '../../src/asset-lod.js';
import {buildSceneV2WithAssets, mountSceneV2WithAssets} from '../../src/scene-v2.js';
import {createWorld} from '../../src/world.js';

const RATE = 60;
/** Half of what the figure takes up as a solid: a box, that no edit of its surface changes. */
export const PROXY = [.4, .7165, .46];
const figure = (id, material, position, rotation) => ({id, asset: 'figure', material, position, rotation, castsShadow: true, receivesShadow: true});
export const MATERIALS = [{id: 'slab', baseColor: [.19, .24, .3], roughness: .95}, {id: 'clay', baseColor: [.72, .4, .26], roughness: .68}, {id: 'plaster', baseColor: [.82, .8, .76], roughness: .85},
  {id: 'bronze', baseColor: [.62, .4, .2], metallic: 1, roughness: .38}, {id: 'slate', baseColor: [.27, .36, .42], roughness: .55}];
export const LIGHTS = [{kind: 'hemisphere', skyColor: '#cfe0ff', groundColor: '#4a3c30', intensity: .7}, {kind: 'directional', direction: [-.55, -1, -.75], intensity: 2.6, castsShadow: true, shadowExtent: 4}];
/** All that the scene says of the figure is its name. */
export const SCENE = {version: '2', environment: {toneMapping: 'neutral', sky: {mode: 'gradient', zenith: '#0f1b2b', horizon: '#35506a', ground: '#141b22'}, environmentLighting: {intensity: .5, source: 'sky'}}, camera: {position: [0, 1.75, 5.6], target: [0, .78, 0], fov: 36}, lights: LIGHTS, materials: MATERIALS, nodes: [
  {id: 'floor', material: 'slab', position: [0, -.1, 0], receivesShadow: true, primitive: {kind: 'box', width: 12, height: .2, depth: 12}},
  figure('hero', 'clay', [0, PROXY[1], .7], [0, 18, 0]), figure('left', 'plaster', [-1.55, PROXY[1], -.5], [0, 38, 0]), figure('right', 'bronze', [1.55, PROXY[1], -.5], [0, -34, 0]),
  figure('falling', 'slate', [.15, 3.4, -1.9], [24, 10, 40])]};
export const WORLD = {format: 'this.world/1', scene: SCENE, simulation: {bodies: [{id: 'floor', mode: 'fixed', shape: {kind: 'box', halfExtents: [6, .1, 6]}},
  ...['hero', 'left', 'right', 'falling'].map(id => ({id, mode: id === 'falling' ? 'dynamic' : 'fixed', shape: {kind: 'box', halfExtents: PROXY}}))]}};

/** The figure alone, made of these assets, with the box of its shadow close around it: a document that each way of drawing is given. */
export const portrait = assets => ({version: '2', environment: SCENE.environment, camera: {position: [.5, .63, 2.9], target: [0, .14, 0], fov: 36}, lights: [LIGHTS[0], {...LIGHTS[1], shadowExtent: 1.3}], materials: MATERIALS.filter(({id}) => id === 'slab' || id === 'clay'),
  nodes: [{...SCENE.nodes[0], position: [0, -PROXY[1] - .1, 0]}, ...assets.map(asset => ({...figure(asset, 'clay', [0, 0, 0], [0, 12, 0]), asset}))]});

/** A Worker that is asked one thing at a time, and answers with what it made and how long that took. */
export function openWorkshop(edit) {
  const worker = new Worker(new URL('./workshop.mjs' + (edit ? '?edit=' + encodeURIComponent(edit) : ''), import.meta.url), {type: 'module'}), waiting = new Map();
  let next = 0;
  worker.onmessage = ({data: {ticket, answer, error}}) => { const {done, fail} = waiting.get(ticket); waiting.delete(ticket); if (error === undefined) done(answer); else fail(new Error(error)); };
  worker.onerror = event => { for (const {fail} of waiting.values()) fail(new Error('workshop: ' + event.message)); waiting.clear(); };
  return {ask: (act, told = {}) => new Promise((done, fail) => { const ticket = next++; waiting.set(ticket, {done, fail}); worker.postMessage({ticket, act, told}); }), close: () => worker.terminate()};
}
/** The catalogue of a few cooked assets, `{id: parts}`: one of several parts is so many assets, `id-0` and on. */
export const catalogue = cooked => createAssetCatalog(Object.entries(cooked).flatMap(([id, parts]) => parts.map((part, k) => ({id: parts.length > 1 ? `${id}-${k}` : id, ...part, license: 'CC0-1.0', provenance: 'this-3d detailed figure'}))));

const quantile = (sorted, q) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? null;
const told = list => { const sorted = [...list].sort((a, b) => a - b); return {p50: quantile(sorted, .5), p95: quantile(sorted, .95), p99: quantile(sorted, .99), most: sorted.at(-1) ?? null}; };

/** Mounts the scene of a catalogue that has `figure`, and opens its world. */
export async function openStage(canvas, assetCatalog, {width = 960, height = 540} = {}) {
  const view = await mountSceneV2WithAssets(canvas, SCENE, {assetCatalog}), world = await createWorld(WORLD, {assetCatalog});
  view.resize(width, height, 1);
  const gl = canvas.getContext('webgl2'), timer = createGpuTimer(gl), revisions = createAssetRevisions(view, SCENE, {assetCatalog, budget: {triangles: 700_000}});
  const follow = () => { const {position, rotation} = world.pose('falling'), body = view.objects.get('falling'); body.position.fromArray(position); body.quaternion.fromArray(rotation); };
  let hero = null, disposed = false, running = 0, due = 0, last = null, frames = null, between = [], failed = null;
  const draw = name => { follow(); timer.time(name, () => view.render(world.tick / RATE)); };
  function turn(now) {
    if (disposed || !running) return;
    requestAnimationFrame(turn);
    try {
      const passed = last === null ? 0 : now - last, started = performance.now();
      last = now;
      due = Math.min(due + passed * RATE / 1000, 4);
      for (; due >= 1; due--) world.step();
      for (const work of between.splice(0)) work();
      draw(frames?.name ?? 'other');
      timer.poll();
      // The first interval of a run is that since the one before.
      if (frames && frames.first) frames.first = false;
      else if (frames) { frames.intervals.push(passed); frames.work.push(performance.now() - started); }
    } catch (error) { failed = error; running = 0; }
  }
  return {
    view, world, gl, revisions,
    /** Lets time pass, or stops it. */
    run() { running = 1; last = null; requestAnimationFrame(turn); },
    halt() { running = 0; },
    /** The frames of a stretch of time: how far apart they came, what each took of the page, and of the graphics processor where it tells. */
    watch(name) { frames = {name, first: true, intervals: [], work: []}; },
    /** How many of them there were so far. */
    seen() { if (failed) throw failed; return frames.intervals.length; },
    told() {
      if (failed) throw failed;
      const {name, intervals, work} = frames, {status, passes} = timer.report();
      frames = null;
      return {frames: intervals.length, interval: told(intervals), page: told(work), graphics: passes[name]?.median ?? status};
    },
    /** Work that is done between two ticks, by the next frame. */
    between: work => new Promise((done, fail) => between.push(() => { try { done(work()); } catch (error) { fail(error); } })),
    /** Decodes another revision of the figure and shows it, on every node that has it, between two ticks. */
    async publish(next) {
      const {cost, changes} = await revisions.stage(next);
      if (changes.length) await (running ? this.between(() => revisions.commit(world.tick)) : revisions.commit(world.tick));
      return cost;
    },
    /** The hero, seen by the level that its distance asks for: `{near, medium, far}`, each the IDs of the assets that it is made of. */
    async levels(assetCatalog, {ids, from}) {
      const parts = Object.fromEntries(Object.entries(ids).map(([level, list]) => [level, list.map((asset, k) => ({id: `${level}-${k}`, asset, material: 'clay', castsShadow: true, receivesShadow: true}))]));
      const document = {version: '2', materials: MATERIALS.filter(({id}) => id === 'clay'), nodes: Object.values(parts).flat()}, built = await buildSceneV2WithAssets(document, {assetCatalog});
      const host = view.objects.get('hero'), shown = view.assets.get('hero').root, groups = Object.entries(parts).map(([id, nodes]) => { const node = new Group(); node.add(...nodes.map(part => built.objects.get(part.id))); host.add(node); return {id, node, from: from[id]}; });
      shown.visible = false;
      const lod = createAssetLod(host, groups.sort((a, b) => a.from - b.from));
      hero = {built, lod, shown, groups, characters: JSON.stringify(document).length};
      return hero;
    },
    /** What is on the canvas once this moment is drawn, whole, from its lower left corner. */
    capture() {
      draw('capture');
      const pixels = new Uint8Array(4 * width * height);
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      return pixels;
    },
    dispose() {
      if (disposed) return;
      disposed = true; running = 0;
      timer.dispose(); revisions.dispose();
      if (hero) { hero.lod.dispose(); for (const {node} of hero.groups) node.removeFromParent(); hero.shown.visible = true; hero.built.dispose(); }
      view.dispose(); world.dispose();
    },
  };
}
