// The figure of 2,006 triangles, made into another one of 200,832 while the world where it stands goes on, and what that costs.
// Nothing is judged here: what is measured and counted goes to who asked (`scripts/detailed-figure-browser.mjs`).
import {BufferAttribute, BufferGeometry, Color, DirectionalLight, HemisphereLight, Mesh, MeshBasicMaterial, MeshStandardMaterial, OrthographicCamera, Scene, WebGLRenderer} from 'three';
import {readHeap, watchWasmMemory} from '../../authoring/world-profile.js';
import {loadAssetGlb} from '../../src/asset-three.js';
import {mountGpuOptics} from '../../src/optics-gpu.js';
import {createOpticsRenderer} from '../../src/optics.js';
import {mountSceneV2, prepareSceneAssets} from '../../src/scene-v2.js';
import {createWorld} from '../../src/world.js';
import {alike} from './alike.mjs';
import {LEVELS, STROKES} from './figure.mjs';
import {SCENE, WORLD, catalogue, openStage, openWorkshop, portrait} from './stage.mjs';

const wasm = watchWasmMemory(), frame = () => new Promise(requestAnimationFrame);
const digests = parts => parts.map(({sha256}) => sha256), same = (a, b) => a.length === b.length && a.every((v, k) => v === b[k]);
/** How far apart two pictures are: how many pixels, and by how many bytes at most. */
function apart(a, b) {
  let pixels = 0, most = 0;
  for (let at = 0; at < a.length; at += 4) { const by = Math.max(Math.abs(a[at] - b[at]), Math.abs(a[at + 1] - b[at + 1]), Math.abs(a[at + 2] - b[at + 2])); if (by) pixels++; most = Math.max(most, by); }
  return {pixels, most};
}

/**
 * One figure alone on a canvas of its own, straight from the side that is asked for: what it covers, and how it is lit. Two ways
 * of having the same triangles cover the very same pixels, or there is a hole.
 */
function openBooth(size) {
  const canvas = Object.assign(document.createElement('canvas'), {width: size, height: size}), renderer = new WebGLRenderer({canvas, antialias: false}), gl = renderer.getContext();
  const scene = new Scene(), camera = new OrthographicCamera(-1.1, 1.1, 1.1, -1.1, .1, 10), sun = new DirectionalLight(0xffffff, 2.5), plain = new MeshBasicMaterial({color: 0xffffff}), lit = new MeshStandardMaterial({color: 0xb8866a, roughness: .7});
  scene.background = new Color(0); scene.add(sun, new HemisphereLight(0xffffff, 0x404040, .6)); renderer.setSize(size, size, false);
  return {
    /** From `turn` degrees around: which pixels it covers, and their colours. */
    see(meshes, turn) {
      const way = turn * Math.PI / 180, look = material => {
        for (const mesh of meshes) mesh.material = material;
        renderer.render(scene, camera);
        const pixels = new Uint8Array(4 * size * size); gl.readPixels(0, 0, size, size, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        return pixels;
      };
      camera.position.set(4 * Math.sin(way), .15, 4 * Math.cos(way)); camera.lookAt(0, .15, 0);
      sun.position.set(3 * Math.sin(way + .7), 2, 3 * Math.cos(way + .7));
      scene.add(...meshes);
      try { return {mask: look(plain), picture: look(lit)}; } finally { scene.remove(...meshes); }
    },
    dispose() { plain.dispose(); lit.dispose(); renderer.dispose(); renderer.forceContextLoss(); },
  };
}
const covered = ({mask}) => { let n = 0; for (let at = 0; at < mask.length; at += 4) n += mask[at] > 0; return n; };
const meshesOf = async (catalog, ids) => { const meshes = []; for (const id of ids) (await loadAssetGlb(catalog, id)).scene.traverse(object => { if (object.isMesh) meshes.push(object); }); return meshes; };

/**
 * The finest level alone, by the materials of Three, by the same with its light `traced`, by the tracer's shader without Three,
 * and by the tracer itself if `tracer` has its bytes. One ray for each pixel, unless four are asked for: a graphics processor puts
 * its four elsewhere in a pixel than the tracer does.
 */
export async function threeWays(assetCatalog, ids, tracer, {size: [width, height] = [360, 240], samples = 1} = {}) {
  const assets = await prepareSceneAssets(assetCatalog, {ids}), document = portrait(ids), canvas = () => globalThis.document.createElement('canvas'), pictures = {}, ms = {};
  const timed = (name, work) => { const since = performance.now(); pictures[name] = work(); ms[name] = performance.now() - since; };
  const three = light => {
    const on = canvas(), view = mountSceneV2(on, document, {assets, light, samples});
    try {
      view.resize(width, height, 1); view.render(0);
      const gl = on.getContext('webgl2'), raw = new Uint8Array(4 * width * height), upright = new Uint8Array(raw.length);
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, raw);
      for (let y = 0; y < height; y++) upright.set(raw.subarray(4 * width * y, 4 * width * (y + 1)), 4 * width * (height - 1 - y));
      return upright;
    } finally { view.dispose(); }
  };
  try {
    if (tracer) { const rust = await createOpticsRenderer(tracer); try { timed('rust', () => rust.render(document, width, height, {samples, assetCatalog})); } finally { rust.dispose(); } }
    const shader = mountGpuOptics(canvas());
    try { timed('shader', () => { shader.render(document, width, height, {samples, assets}); return shader.readPixels(); }); } finally { shader.dispose(); }
    timed('traced', () => three('traced')); timed('three', () => three('screen'));
    // What Rust draws is what the others are held to; where it was not built, its shader is.
    const [reference, ...others] = Object.keys(pictures);
    return {size: [width, height], reference, characters: JSON.stringify(document).length, ms, ways: Object.fromEntries(others.map(name => [name, alike(pictures[reference], pictures[name], width)])), pictures};
  } finally { assets.dispose(); }
}

/**
 * `edit` is where a server runs the native editor, for a machine without WebAssembly of it. `tracer` has the bytes of the
 * Rust tracer, where it was built. `frames` is how many are watched while nothing is edited, `every` how many strokes there are
 * between two revisions that are shown, and `phase` is told what is under way.
 */
export async function figureWitness(canvas, {edit, tracer = null, frames = 240, every = 6, ledger = null, phase = () => {}} = {}) {
  const shop = openWorkshop(edit), report = {strokes: STROKES.length, ms: {}, bytes: {}, triangles: {}};
  const memory = async () => ({heap: await readHeap(), wasm: wasm.bytes(), workshop: (await shop.ask('memory')).wasm, buffers: ledger?.live().bufferBytes ?? null});
  const spent = (name, {ms}) => { report.ms[name] = ms; };
  let stage;
  try {
    // The figure as it was, and the world where it stands.
    const before = await shop.ask('start'), firstCatalogue = await catalogue({figure: before.parts});
    report.triangles.start = before.triangles; report.bytes.start = before.parts[0].bytes.byteLength;
    stage = await openStage(canvas, firstCatalogue);
    const {width, height} = canvas; report.size = [width, height];
    const {world} = stage, watched = async (name, count) => { stage.watch(name); while (!(await frame(), stage.seen() >= count)); return stage.told(); };
    const beheld = {position: world.pose('hero').position, rotation: world.pose('hero').rotation};
    stage.run(); phase('start');
    await watched('warm', 60);
    report.memory = {start: await memory()};
    report.frames = {start: await watched('start', frames)};

    // It is made even and cut, then stroked, in the workshop; the world goes on and is looked at.
    const opened = await shop.ask('open', {name: 'live', levels: [LEVELS.far, LEVELS.medium]});
    spent('open', opened);
    report.triangles.even = opened.source;
    const shown = [], waits = [];
    stage.watch('editing'); phase('editing');
    let cooked, earlier, asked = 0;
    for (let at = 0; at < STROKES.length;) {
      // The last stroke comes alone: it is the one that is taken back.
      const next = at === STROKES.length - 1 ? 1 : Math.min(every, STROKES.length - 1 - at), since = performance.now();
      asked += (await shop.ask('stroke', {name: 'live', strokes: STROKES.slice(at, at += next)})).ms;
      earlier = cooked;
      cooked = await shop.ask('cook', {name: 'live', level: 1});
      const cost = await stage.publish(await catalogue({figure: cooked.parts}));
      waits.push(performance.now() - since);
      shown.push({strokes: at, sha256: cooked.parts[0].sha256, triangles: cost.triangles, tick: world.tick});
    }
    report.frames.editing = stage.told();
    report.ms.stroke = asked / STROKES.length; report.ms.revision = waits.sort((a, b) => a - b)[waits.length >> 1]; spent('cookMedium', cooked);
    report.revisions = shown; report.memory.edited = await memory();

    // A stroke is taken back and made again: the same bytes as before each time, and the very same picture.
    stage.halt(); phase('undo');
    const after = stage.capture(), again = stage.capture();
    report.steady = apart(after, again);
    const undone = await shop.ask('undo', {name: 'live'}), back = await shop.ask('cook', {name: 'live', level: 1});
    await stage.publish(await catalogue({figure: back.parts}));
    const without = stage.capture();
    const redone = await shop.ask('redo', {name: 'live'}), forth = await shop.ask('cook', {name: 'live', level: 1});
    await stage.publish(await catalogue({figure: forth.parts}));
    const with_ = stage.capture();
    spent('undo', undone); spent('redo', redone);
    report.undo = {back: same(digests(back.parts), digests(earlier.parts)), forth: same(digests(forth.parts), digests(cooked.parts)), without: apart(after, without), with: apart(after, with_)};
    // And the view alone goes back to what it showed, with nothing decoded.
    stage.revisions.undo(world.tick);
    report.undo.kept = apart(without, stage.capture());
    await stage.publish(await catalogue({figure: forth.parts}));

    // The journal makes the same figure again, and the finest level, that was not there while it was stroked.
    const {journal} = await shop.ask('journal', {name: 'live'});
    const replay = await shop.ask('open', {name: 'again', levels: [LEVELS.far, LEVELS.medium], journal}); spent('replay', replay);
    const repeat = [await shop.ask('cook', {name: 'again', level: 0}), await shop.ask('cook', {name: 'again', level: 1})];
    await shop.ask('close', {name: 'again'});
    const far = await shop.ask('cook', {name: 'live', level: 0});
    report.replay = {journal: JSON.stringify(journal).length, same: same(digests(repeat[1].parts), digests(cooked.parts)) && same(digests(repeat[0].parts), digests(far.parts))};
    const finest = await shop.ask('open', {name: 'near', levels: [LEVELS.near], journal}); spent('near', finest);
    const near = await shop.ask('cook', {name: 'near', level: 0}); spent('cookNear', near);
    report.replay.near = same(digests((await shop.ask('cook', {name: 'near', level: 0})).parts), digests(near.parts));
    const bare = await shop.ask('bare', {name: 'near', level: 0});
    await shop.ask('close', {name: 'near'});
    const levels = {near: near.parts, medium: cooked.parts, far: far.parts};
    for (const [name, {triangles, parts}] of Object.entries({near, medium: cooked, far})) { report.triangles[name] = triangles; report.bytes[name] = parts.map(({bytes}) => bytes.byteLength); }
    report.digests = {start: digests(before.parts), ...Object.fromEntries(Object.entries(levels).map(([name, parts]) => [name, digests(parts)]))};

    // The hero by levels, all of them by reference.
    const whole = await catalogue({...levels, figure: cooked.parts}), ids = {near: near.parts.map((_, k) => 'near-' + k), medium: ['medium'], far: ['far']};
    const hero = await stage.levels(whole, {ids, from: {near: 0, medium: 7, far: 14}});
    const drawn = () => hero.groups.filter(({node}) => node.visible).flatMap(({node}) => { const found = []; node.traverse(object => { if (object.isMesh) found.push(object); }); return found; }).reduce((sum, {geometry}) => sum + geometry.index.count / 3, 0);
    report.document = {scene: JSON.stringify(SCENE).length, hero: hero.characters};
    report.levels = [4, 8, 16, 4].map(distance => ({distance, level: hero.lod.sample(distance).id, triangles: drawn()}));
    const detailed = stage.capture();
    stage.run(); phase('near');
    await watched('warm', 30);
    report.frames.near = await watched('near', frames);
    hero.lod.sample(8); phase('medium'); await watched('warm', 30);
    report.frames.medium = await watched('medium', frames);
    hero.lod.sample(16); phase('far'); await watched('warm', 30);
    report.frames.far = await watched('far', frames);
    hero.lod.sample(0); report.memory.near = await memory();
    stage.halt(); phase('judging');

    // The world never heard of any of it: another one, that nobody looked at, is the same after as many ticks.
    const alone = await createWorld(WORLD, {assetCatalog: firstCatalogue});
    while (alone.tick < world.tick) alone.step();
    report.world = {ticks: world.tick, same: JSON.stringify(alone.checkpoint()) === JSON.stringify(world.checkpoint()), hero: JSON.stringify(beheld) === JSON.stringify({position: world.pose('hero').position, rotation: world.pose('hero').rotation}), fell: world.pose('falling').position[1]};
    alone.dispose();

    // What changed of its outline and of its relief; and that six parts have neither a hole nor a seam where they meet: they
    // are held against the editor's own triangles, that no cook ever saw, in one piece.
    const booth = openBooth(720), made = [];
    try {
      const one = new BufferGeometry(); one.setAttribute('position', new BufferAttribute(bare.positions, 3)); one.setIndex(new BufferAttribute(bare.indices, 1)); one.computeVertexNormals();
      const piece = [new Mesh(one)], parts = await meshesOf(whole, ids.near), old = await meshesOf(firstCatalogue, ['figure']), middle = await meshesOf(whole, ['medium']), afar = await meshesOf(whole, ['far']);
      made.push(...piece, ...parts, ...old, ...middle, ...afar);
      report.turns = Array.from({length: 8}, (_, k) => {
        const turn = 45 * k + 9, [was, is, whole, half, small] = [old, parts, piece, middle, afar].map(meshes => booth.see(meshes, turn)), row = {turn, was: covered(was), is: covered(is), added: 0, lost: 0, relief: 0, holes: 0, seam: 0, seams: 0, medium: 0, far: 0};
        for (let at = 0; at < is.mask.length; at += 4) {
          const [a, b, c, d, e] = [was, is, whole, half, small].map(({mask}) => mask[at] > 0), by = (x, y) => Math.max(...[0, 1, 2].map(k => Math.abs(x.picture[at + k] - y.picture[at + k])));
          row.added += b && !a; row.lost += a && !b; row.relief += a && b && by(was, is) > 8; row.holes += b !== c; row.medium += b !== d; row.far += b !== e;
          if (b && c) { const out = by(is, whole); row.seam = Math.max(row.seam, out); row.seams += out > 0; }
        }
        return row;
      });
      // Points that two parts share have one normal.
      const normals = new Map(); let shared = 0, split = 0;
      for (const {geometry: {attributes: {position, normal}}} of parts) for (let k = 0; k < position.count; k++) {
        const at = `${position.getX(k)},${position.getY(k)},${position.getZ(k)}`, way = `${normal.getX(k)},${normal.getY(k)},${normal.getZ(k)}`, known = normals.get(at);
        if (known === undefined) normals.set(at, way); else { shared++; split += known !== way; }
      }
      report.borders = {parts: parts.length, shared, split};
    } finally { for (const {geometry} of made) geometry.dispose(); booth.dispose(); }
    phase('ways');
    const {pictures, ...portraits} = await threeWays(whole, ids.near, tracer);
    report.portrait = portraits;
    return {report, pictures: {after, detailed, ways: pictures}};
  } finally { stage?.dispose(); shop.close(); }
}
