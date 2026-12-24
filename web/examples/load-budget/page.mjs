// A load on a page: what a frame of it asks of the processor to tick, of the page to tell it, and of the graphics processor to
// draw it; how long until a first picture; what it holds; and what becomes of it when it is asked too much, put to sleep, loses
// its context, or is opened and closed again and again. Nothing is judged here: `profiles.mjs` has the budgets.
import {AnimationMixer, MeshStandardMaterial} from 'three';
import {engineMotion} from '@this-rs/3d';
import {createAssetCatalog} from '@this-rs/3d/assets';
import {decodeTile, tileMesh} from '@this-rs/3d/cell-tiles';
import {createTileStage} from '@this-rs/3d/cell-three';
import {mountSceneV2, mountSceneV2WithAssets} from '@this-rs/3d/scene-v2';
import {createWorld} from '@this-rs/3d/world';
import {createGpuTimer, readHeap, watchWasmMemory} from '@this-rs/3d/world-profile';
import {makeProfileRig} from '../loaded-glb-profile/rig.mjs';
import {loadCorpus} from './corpus.mjs';
import {COUNT, SIZE, countryFiles, countryOf, heightAt, openLoad} from './loads.mjs';
import {ledger as worldLedger} from './measure.mjs';

const wasm = watchWasmMemory(), book = worldLedger(createWorld), next = () => new Promise(requestAnimationFrame), wait = ms => new Promise(done => setTimeout(done, ms));
const LIGHTS = extent => [{kind: 'hemisphere', skyColor: '#dfe8ff', groundColor: '#6a5a48', intensity: .8}, {kind: 'directional', direction: [-.5, -1, -.6], intensity: 2.2, ...(extent ? {castsShadow: true, shadowExtent: extent} : {})}];
const MATERIALS = [{id: 'ground', baseColor: [.32, .38, .42], roughness: .95}, {id: 'one', baseColor: [.76, .42, .24], roughness: .6}, {id: 'two', baseColor: [.3, .55, .62], roughness: .5}];

/** The corpus of falling bodies, lit and seen whole. */
function yard(source) {
  const nodes = source.scene.nodes, floor = nodes.filter(({id}) => id.startsWith('floor')), wide = Math.max(...floor.map(({position: [x]}) => x)) + 2, middle = wide / 2 - 1;
  return {version: '2', camera: {position: [middle, 5 + .55 * wide, 6 + .8 * wide], target: [middle, .4, 1.5], fov: 45}, lights: LIGHTS(Math.min(48, wide)), materials: MATERIALS,
    nodes: nodes.filter(({id}) => !id.startsWith('zone')).map((node, k) => ({...node, material: node.id.startsWith('floor') ? 'ground' : k % 2 ? 'one' : 'two', castsShadow: !node.id.startsWith('floor'), receivesShadow: true}))};
}
/** As many solids, of four kinds in equal parts at any scale, on a field that is seen whole. */
function field(count) {
  const step = .8, kinds = [{kind: 'box', width: .5, height: .5, depth: .5}, {kind: 'sphere', radius: .3}, {kind: 'cylinder', radius: .25, height: .6}, {kind: 'capsule', radius: .2, halfHeight: .2}], wide = count > 1024 ? 64 : 32, deep = count / wide;
  const places = Array.from({length: count}, (_, k) => ({x: k % wide, z: Math.floor(k / wide), k}));
  return {version: '2', camera: {position: [0, 26, 40], target: [0, 0, 0], fov: 50}, lights: LIGHTS(40), materials: MATERIALS, nodes: [{id: 'ground', material: 'ground', receivesShadow: true, primitive: {kind: 'plane', width: 70, depth: 70}},
    ...kinds.map((primitive, kind) => ({id: primitive.kind, material: kind % 2 ? 'one' : 'two', castsShadow: true, receivesShadow: true, primitive,
      instances: places.filter(({x, z}) => x % 2 + 2 * (z % 2) === kind).map(({x, z, k}) => ({position: [(x - wide / 2 + .5) * step, .4, (z - deep / 2 + .5) * step], rotation: [0, k * 37 % 360, 0]}))}))]};
}
let rig;
async function cloths(count) {
  if (!rig) { const bytes = new Uint8Array(makeProfileRig()), sha256 = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), byte => byte.toString(16).padStart(2, '0')).join(''); rig = await createAssetCatalog([{id: 'cloth', bytes, sha256, license: 'CC0-1.0', provenance: 'examples/loaded-glb-profile'}]); }
  const side = Math.ceil(Math.sqrt(count));
  return {version: '2', camera: {position: [0, 3 + .8 * side, 3 + 1.9 * side], target: [0, 1, 0], fov: 45}, lights: LIGHTS(20), materials: MATERIALS, nodes: [{id: 'ground', material: 'ground', receivesShadow: true, primitive: {kind: 'plane', width: 40, depth: 40}},
    ...Array.from({length: count}, (_, k) => ({id: 'cloth-' + k, asset: 'cloth', position: [(k % side - (side - 1) / 2) * 1.6, 0, (Math.floor(k / side) - (side - 1) / 2) * 1.6], castsShadow: true, receivesShadow: true}))]};
}
/** Where a body is, for its object; one that fell off the world is no longer shown. */
const place = (view, id, pose) => { const object = view.objects.get(id); object.visible = !!pose; if (!pose) return; object.position.fromArray(pose.position); if (pose.rotation) object.quaternion.fromArray(pose.rotation); };

/** What is on the canvases of a load, and how a frame of it is drawn. */
async function openView(axis, scale, canvases, {width, height, quality}) {
  const mount = (canvas, source, size = [width, height]) => { const view = mountSceneV2(canvas, source, {quality}); view.resize(...size, 1); return view; };
  if (axis === 'instances') {
    const view = mount(canvases[0], field(COUNT(axis, scale))), {camera} = view, {x, z} = camera.position, far = Math.hypot(x, z);
    return {views: [view], load: await openLoad(axis, scale), draw(time) { camera.position.set(far * Math.sin(time / 9), camera.position.y, far * Math.cos(time / 9)); camera.lookAt(0, 0, 0); view.render(time); }};
  }
  if (axis === 'rigs') {
    const load = await openLoad(axis, scale), source = await cloths(COUNT(axis, scale)), view = await mountSceneV2WithAssets(canvases[0], source, {assetCatalog: rig, quality});
    view.resize(width, height, 1);
    const mixers = [...view.assets.values()].map(({root, clips}, k) => { const mixer = new AnimationMixer(root); mixer.clipAction(clips[0]).play(); mixer.setTime(k * .13); return mixer; });
    let before = 0;
    return {views: [view], load, draw(time) { for (const mixer of mixers) mixer.update(time - before); before = time; view.render(time); }, dispose() { for (const mixer of mixers) mixer.uncacheRoot(mixer.getRoot()); }};
  }
  if (axis === 'cells') {
    const source = countryOf(scale), files = countryFiles(), nodes = source.scene.nodes.filter(({id}) => id !== 'tile').map(node => ({...node, material: 'one'}));
    const view = mount(canvases[0], {version: '2', camera: {position: [0, 60, 0], target: [60, 0, 0], fov: 60}, lights: LIGHTS(), materials: MATERIALS, nodes}), material = new MeshStandardMaterial({color: 0x6f8a52, roughness: 1}), stage = createTileStage({parent: view.scene, material});
    const load = await openLoad(axis, scale, {make: book.create, files, view: {...stage, levels: [2], keepRadius: 2, maxResident: 64 * scale, maxLoading: 12 * scale, async prepare(cell, {level}) { const tile = decodeTile(files(cell)); return stage.visual(cell, {tile, mesh: tileMesh(tile)}, {level}); }}});
    return {views: [view], load, draw(time) {
      const {world} = load, [x, y, z] = world.pose('traveller-0').position, [ox, , oz] = world.origin;
      for (const {id} of nodes) place(view, id, world.pose(id));
      view.camera.position.set(x - 16, Math.max(y + 7, heightAt(x - 16 + ox, z + oz) + 3), z + 3); view.camera.lookAt(x + 30, y - 2, z);
      view.render(time);
    }, dispose() { material.dispose(); }};
  }
  // One yard, or as many worlds, each on a canvas of its own and a quarter as large.
  const alone = axis === 'bodies', sources = alone ? [loadCorpus(scale)] : Array.from({length: scale}, (_, k) => loadCorpus(1, 0x10ad + k)), load = await openLoad(axis, scale, {make: book.create});
  const views = sources.map((source, k) => mount(canvases[k], yard(source), alone ? undefined : [width / 2, height / 2])), worlds = alone ? [load.world] : load.worlds.map(({world}) => world);
  const moving = sources.map(({simulation: {bodies, actors}}) => [...bodies.filter(({mode}) => mode === 'dynamic'), ...actors].map(({id}) => id));
  return {views, load, draw(time) { views.forEach((view, k) => { for (const id of moving[k]) place(view, id, worlds[k].pose(id)); view.render(time); }); }};
}

const quantile = (sorted, q) => sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)] ?? null;
export const told = list => { const sorted = [...list].sort((a, b) => a - b); return {p50: quantile(sorted, .5), p95: quantile(sorted, .95), p99: quantile(sorted, .99), max: sorted.at(-1) ?? null}; };

/**
 * Opens a load on `canvases`, runs it by the frames of the page, and says what it costs. `fault` slows some ticks down
 * (`slow` milliseconds, one in twelve) or keeps what should be released (`kept`): what a gate has to see.
 */
export async function openRun(axis, scale, canvases, {width = 1280, height = 720, quality = 'standard', fault = {}, ledger = null} = {}) {
  const since = performance.now(), {views, load, draw, dispose} = await openView(axis, scale, canvases, {width, height, quality}), built = performance.now(), gls = views.map((_, k) => canvases[k].getContext('webgl2')), pixel = new Uint8Array(4);
  // A first picture is there once its bytes are.
  draw(0); for (const gl of gls) gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
  const start = performance.now() - since, picture = start - (built - since), timers = gls.map(gl => createGpuTimer(gl, {keep: 2000}));
  let ticks = 0, pending = 0, last = null, on = true, frames = [], stall = 0, failed = null, closed = false;
  const busy = ms => { for (const until = performance.now() + ms; performance.now() < until;); };
  function frame(now) {
    if (!on || closed) return;
    requestAnimationFrame(frame);
    try {
      const elapsed = last === null ? 0 : now - last;
      last = now;
      // The engine's own clock: a sixtieth of a second a tick, five at most in a frame. What is beyond is let go, not caught up.
      const {steps, remainder} = engineMotion.fixedFrame(pending, elapsed / 1000), begun = performance.now();
      pending = remainder;
      for (let k = 0; k < steps; k++) { load.tick(); ticks++; if (fault.slow && ticks % 12 === 0) busy(fault.slow); }
      const ticked = performance.now();
      if (stall) busy(stall);
      const told = performance.now();
      // One canvas is timed whole; several are told apart by nobody, and each has its own.
      timers[0].time('frame', () => draw(ticks / 60));
      const drawn = performance.now();
      for (const timer of timers) timer.poll();
      frames.push({interval: elapsed, steps, tick: steps ? (ticked - begun) / steps : null, submit: drawn - told, work: drawn - begun});
    } catch (error) { failed = error; on = false; }
  }
  const go = () => { on = true; last = null; requestAnimationFrame(frame); };
  const collect = async count => { frames = []; while (frames.length < count) { await next(); if (failed) throw failed; } return frames.splice(0); };
  // How many ticks more than its time a frame ran: one is what was left over from the frame before, two would be a rush.
  const rush = list => Math.max(...list.map(({steps, interval}) => steps - interval * 60 / 1000));
  const figures = list => ({frames: list.length, interval: told(list.map(({interval}) => interval)), tick: told(list.flatMap(({tick}) => tick === null ? [] : [tick])), submit: told(list.map(({submit}) => submit)), work: told(list.map(({work}) => work))});
  // Where a host can ask for a collection, what is left after it, at once; a page that is alone in its process is otherwise told by its browser, which takes its time.
  const heap = async () => { if (!globalThis.gc || !performance.memory) return (await readHeap())?.bytes ?? null; globalThis.gc(); return performance.memory.usedJSHeapSize; };
  const held = async () => ({heap: await heap(), wasm: wasm.bytes(), worlds: book.live, ...(ledger ? {gl: ledger.live()} : {})});
  go();
  const run = {
    start, picture, get ticks() { return ticks; }, load, views,
    /** `count` frames once the first `warm` ones are past, while what runs often is still being compiled. */
    async steady(count, warm = 240) {
      const early = figures(await collect(warm)), list = await collect(count), {status, passes} = timers[0].report();
      return {early: {interval: early.interval, tick: early.tick, submit: early.submit}, ...figures(list), graphics: views.length > 1 ? 'several canvases' : passes.frame ? {p50: passes.frame.median, max: passes.frame.most, samples: passes.frame.samples} : status, held: await held()};
    },
    /** Every frame asks `ms` more than it has, for `count` of them; then how long it takes to be as before. */
    async overload(ms, count, calm, seen = 120) {
      const from = ticks; stall = ms; const during = await collect(count); stall = 0; const after = await collect(seen);
      const late = after.findIndex((_, k) => after.slice(k, k + 10).every(({interval}) => interval <= calm.interval.p50 * 1.5 + 2));
      return {asked: ms, during: figures(during), steps: Math.max(...during.map(({steps}) => steps)), ticks: ticks - from, frames: late, rush: rush(after), after: figures(after.slice(-60))};
    },
    /** No frame is asked for during `ms`, as for a page that is hidden; then the first ones back. */
    async sleep(ms, seen = 60) {
      const was = last; on = false; await wait(ms); on = true;
      // The time that was slept is all there at the first frame back.
      last = was; const from = ticks; requestAnimationFrame(frame);
      const after = await collect(seen);
      return {slept: after[0].interval, first: after[0].steps, ticks: ticks - from, rush: rush(after), work: after[0].work, tick: after[0].tick, submit: after[0].submit, after: figures(after.slice(-40))};
    },
    /** Notes every frame from now on, and when the page is hidden and shown, for whoever sends it to the background; `back` tells what came of it. */
    leave() {
      frames = []; const since = performance.now(), seen = []; let away = 0, left = null;
      const changed = () => { const now = performance.now(); if (document.hidden) left = now; else if (left !== null) { away += now - left; left = null; } seen.push(document.hidden); };
      document.addEventListener('visibilitychange', changed);
      run.back = async () => {
        document.removeEventListener('visibilitychange', changed); if (left !== null) changed();
        const gap = frames.reduce((a, b) => b.interval > a.interval ? b : a), after = await collect(90);
        return {hidden: away, whole: performance.now() - since, gap: gap.interval, first: gap.steps, rush: rush(after), after: figures(after.slice(-60))};
      };
    },
    /** The contexts are lost while the load goes on, and come back. */
    async lose(ms, seen = 90) {
      const before = ledger?.live(), from = ticks, tools = gls.map(gl => gl.getExtension('WEBGL_lose_context')), heard = name => Promise.all(gls.map((_, k) => new Promise(done => canvases[k].addEventListener(name, done, {once: true}))));
      const lost = heard('webglcontextlost'); for (const tool of tools) tool.loseContext(); await lost;
      // What was made is gone with the context, and is not deleted: what is made again is told from there.
      const during = gls.every(gl => gl.isContextLost()), gone = ledger?.live(); await wait(ms);
      const between = ticks - from, back = heard('webglcontextrestored'), begun = performance.now(); for (const tool of tools) tool.restoreContext(); await back; await collect(2);
      const came = performance.now() - begun, after = await collect(seen);
      return {during, ticksMeanwhile: between, back: came, lost: Number(gls.some(gl => gl.isContextLost())), after: figures(after.slice(-60)), ...(before ? {bufferBytes: before.bufferBytes, excess: Math.max(0, ledger.live().bufferBytes - gone.bufferBytes - before.bufferBytes)} : {})};
    },
    held,
    async close() {
      if (closed) return;
      closed = true; await next();
      // What the graphics processor still has to draw of this load is told, and is not left for the next one to wait for.
      const since = performance.now(); if (!gls.some(gl => gl.isContextLost())) for (const gl of gls) gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      run.queued = performance.now() - since;
      for (const timer of timers) timer.dispose();
      dispose?.();
      if (!fault.kept) { for (const view of views) view.dispose(); load.dispose(); }
    },
  };
  return run;
}

/** Opens a load, runs it and closes it, `count` times on the same canvases: what stays each time, of WebGL beyond what there was before the first. */
export async function cycle(axis, scale, canvases, count, options = {}) {
  const rows = [], before = options.ledger?.live(), beyond = now => Object.fromEntries(Object.entries(now).map(([key, value]) => [key, value - before[key]]));
  for (let k = 0; k < count; k++) {
    const run = await openRun(axis, scale, canvases, {...options, fault: {...options.fault, kept: options.fault?.kept && k % 2 === 1}});
    await run.steady(20, 5); await run.close();
    globalThis.gc?.(); await wait(50); globalThis.gc?.();
    const {gl, ...held} = await run.held(); rows.push({...held, ...(gl ? {gl: beyond(gl)} : {})});
  }
  return rows;
}
export const cellSize = SIZE;
