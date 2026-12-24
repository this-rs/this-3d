// A figure that nods and looks about is made into another one while it does so, and looked at from close by: whether it goes on where
// it was, whether it opens anywhere, and how far its levels are from one another. Nothing is judged here: what is measured goes to
// who asked (`scripts/moving-figure-browser.mjs`).
import {BufferAttribute, BufferGeometry, SkinnedMesh} from 'three';
import {createAssetAnimator} from '../../src/asset-animation.js';
import {disposeAssetRoots} from '../../src/asset-scene-resources.js';
import {loadAssetGlb} from '../../src/asset-three.js';
import {createWorld} from '../../src/world.js';
import {apart, covered, openBooth} from '../detailed-figure/booth.mjs';
import {openStage, openWorkshop} from '../detailed-figure/stage.mjs';
import {CUTS, FEWER, STROKES} from './figure.mjs';
import {outlinesApart} from './outlines.mjs';
import {WORKSHOP, WORLD, animate, catalogue} from './stage.mjs';

const frame = () => new Promise(requestAnimationFrame), names = ['near', 'medium', 'far'], SIZE = 720, WIDE = 2.2;
/** When it is looked at, over its clip, and from where. */
const TICKS = [0, 24, 57, 96, 130, 171, 205], TURNS = [9, 99, 189, 279];

/** A level from a catalogue, with who moves it. */
async function open(assetCatalog, id) {
  const {scene: root, animations} = await loadAssetGlb(assetCatalog, id), animator = createAssetAnimator(root, animations, {approvedNames: ['look']});
  animator.play('look', {atTick: 0, loop: true});
  return {root, animations, animator};
}
/** The same surface in one piece on the bones of `root`: a point once, as the workshop has it, for the four that move it there. */
function onePiece({positions, indices, joints, weights, shapes}, root) {
  const geometry = new BufferGeometry(); let skinned;
  root.traverse(node => { if (node.isSkinnedMesh) skinned ??= node; });
  geometry.setAttribute('position', new BufferAttribute(positions, 3)); geometry.setIndex(new BufferAttribute(indices, 1));
  geometry.setAttribute('skinIndex', new BufferAttribute(joints, 4)); geometry.setAttribute('skinWeight', new BufferAttribute(weights, 4));
  geometry.morphAttributes.position = Object.keys(skinned.morphTargetDictionary).map(name => Object.assign(new BufferAttribute(shapes[name], 3), {name})); geometry.morphTargetsRelative = true; geometry.computeVertexNormals();
  const mesh = new SkinnedMesh(geometry, skinned.material); mesh.normalizeSkinWeights(); mesh.frustumCulled = false;
  mesh.bind(skinned.skeleton, skinned.bindMatrix); mesh.morphTargetInfluences = skinned.morphTargetInfluences;
  return mesh;
}

/**
 * `edit` is where a server runs the native editor, for a machine without WebAssembly of it. `frames` is how many are watched while
 * nothing is edited, `every` how many strokes there are between two files that are shown, and `phase` is told what is under way.
 */
export async function movingWitness(canvas, {edit, frames = 240, every = 6, phase = () => {}} = {}) {
  const shop = openWorkshop(edit, WORKSHOP()), report = {strokes: STROKES.length, ms: {}, bytes: {}, triangles: {}}, stages = [];
  const same = (a, b) => a[0].sha256 === b[0].sha256, figure = ({parts}) => catalogue({figure: parts}), show = () => openStage(canvas, first, {document: WORLD, animate});
  let first;
  try {
    const before = await shop.ask('start'); first = await figure(before);
    report.triangles.start = before.triangles; report.bytes.start = before.parts[0].bytes.byteLength; report.digests = {start: before.parts[0].sha256};
    const stage = await show(); stages.push(stage);
    const {world} = stage, watched = async (name, count) => { stage.watch(name); while (!(await frame(), stage.seen() >= count)); return stage.told(); };
    stage.run(); phase('start'); await watched('warm', 60);
    report.frames = {start: await watched('start', frames)};

    // Stroked in the workshop while it goes on; each file takes the place of the one before between two ticks.
    const opened = await shop.ask('open', {name: 'live', levels: [CUTS.live]}), waits = [], swaps = [];
    report.ms.open = opened.ms; report.bones = opened.bones; stage.watch('editing'); phase('editing');
    let cooked, asked = 0; const shown = [];
    for (let at = 0; at < STROKES.length;) {
      const next = at === STROKES.length - 1 ? 1 : Math.min(every, STROKES.length - 1 - at), since = performance.now();
      asked += (await shop.ask('stroke', {name: 'live', strokes: STROKES.slice(at, at += next)})).ms;
      cooked = await shop.ask('cook', {name: 'live', level: 0});
      const {triangles} = await stage.publish(await figure(cooked), ms => swaps.push(ms));
      waits.push(performance.now() - since); shown.push({strokes: at, sha256: cooked.parts[0].sha256, triangles, tick: world.tick});
    }
    const middle = list => [...list].sort((a, b) => a - b)[list.length >> 1];
    report.frames.editing = stage.told(); report.revisions = shown; report.ms.stroke = asked / STROKES.length; report.ms.revision = middle(waits); report.ms.swap = Math.max(...swaps); report.ms.cook = cooked.ms;

    // In the middle of its clip: the file of before is put back, and the picture is that of a figure that nobody touched.
    stage.halt(); phase('undo');
    const journal = (await shop.ask('journal', {name: 'live'})).journal, still = await openStage(Object.assign(document.createElement('canvas'), {width: canvas.width, height: canvas.height}), first, {document: WORLD, animate}); stages.push(still);
    const to = (one, tick) => { while (one.world.tick < tick) one.world.step(); return one.capture(); }, start = world.tick;
    await stage.publish(first); to(still, start);
    report.undo = [];
    for (const after of [0, 41, 97]) {
      const old = to(stage, start + after), control = to(still, start + after); await stage.publish(await figure(cooked));
      const other = stage.capture(); stage.revisions.undo(world.tick);
      const back = stage.capture(); report.undo.push({tick: world.tick, changed: apart(old, other), back: apart(old, back), control: apart(control, back)});
    }
    // What a second picture of the same moment has that is not the same: nothing, or an engine draws a view twice in two ways.
    report.steady = apart(stage.capture(), stage.capture());
    const alone = await createWorld(WORLD, {assetCatalog: first}); while (alone.tick < world.tick) alone.step();
    report.world = {ticks: world.tick, same: JSON.stringify(alone.checkpoint()) === JSON.stringify(world.checkpoint())}; alone.dispose();
    await stage.publish(await figure(cooked)); const pictures = {after: stage.capture()};

    // From close by, at some moments of its clip and from four sides: its two parts against the same surface in one piece, and each
    // level against the finest; one animator goes from one to the next.
    phase('booth');
    const finest = await shop.ask('open', {name: 'near', levels: [CUTS.near], journal}); report.ms.near = finest.ms;
    const near = await shop.ask('cook', {name: 'near', level: 0}), [medium, far] = [await shop.ask('coarser', {name: 'near', level: 0, triangles: FEWER.medium}), await shop.ask('coarser', {name: 'near', level: 0, triangles: FEWER.far})], bare = await shop.ask('bare', {name: 'near', level: 0}), torn = await shop.ask('apart', {name: 'live', stroke: {op: 'sculpt', brush: 'inflate', center: [0, -.42, .2], radius: .2, strength: .03}});
    await shop.ask('close', {name: 'near'});
    const levels = {near, medium, far}; for (const [name, {triangles, parts: [{bytes, sha256}]}] of Object.entries({live: cooked, ...levels})) { report.triangles[name] = triangles; report.bytes[name] = bytes.byteLength; report.digests[name] = sha256; }
    const again = await shop.ask('open', {name: 'again', levels: [CUTS.live], journal}); report.replay = {journal: JSON.stringify(journal).length, same: same((await shop.ask('cook', {name: 'again', level: 0})).parts, cooked.parts), ms: again.ms};
    report.coarser = {medium: medium.journal, far: far.journal};
    const all = await catalogue({...Object.fromEntries(names.map(name => [name, levels[name].parts])), torn: torn.parts}), booth = openBooth(SIZE), made = {};
    for (const name of [...names, 'torn']) made[name] = await open(all, name);
    const {animator} = made.near, prepared = {medium: animator.prepare(made.medium.root, made.medium.animations), far: animator.prepare(made.far.root, made.far.animations)}, pieces = {near: onePiece(bare, made.near.root), torn: onePiece(torn.whole, made.torn.root)};
    /** What the parts of a figure cover, and how they are lit, against the same surface in one piece on the same bones. */
    const against = (name, turn) => {
      const {root} = made[name], parts = booth.see([root], turn), hidden = [];
      root.traverse(node => { if (node.isMesh) { hidden.push(node); node.visible = false; } });
      root.add(pieces[name]); const whole = booth.see([root], turn); root.remove(pieces[name]); for (const node of hidden) node.visible = true;
      let seam = 0;
      for (let at = 0; at < parts.mask.length; at += 4) if (parts.mask[at] && whole.mask[at]) seam = Math.max(seam, Math.abs(parts.picture[at] - whole.picture[at]), Math.abs(parts.picture[at + 1] - whole.picture[at + 1]), Math.abs(parts.picture[at + 2] - whole.picture[at + 2]));
      return {parts, covers: covered(parts), holes: outlinesApart(parts.mask, whole.mask, SIZE).pixels, seam};
    };
    try {
      report.looks = [];
      for (const tick of TICKS) for (const turn of TURNS) {
        animator.sample(tick); const {parts, ...row} = against('near', turn);
        // The same animator shows each level at that moment, and comes back.
        for (const name of ['medium', 'far']) { const home = animator.moveTo(prepared[name]), {furthest, pixels} = outlinesApart(parts.mask, booth.see([made[name].root], turn).mask, SIZE); animator.moveTo(home); row[name] = {furthest: furthest * WIDE / SIZE, pixels}; }
        report.looks.push({tick, turn, ...row});
      }
      // Cut and stroked apart, the same two parts come open: what is looked for is seen when it is there.
      const holes = TICKS.flatMap(tick => { made.torn.animator.sample(tick); return TURNS.map(turn => against('torn', turn).holes); });
      report.torn = {looks: holes.length, open: holes.filter(Boolean).length, most: Math.max(...holes)};
    } finally { for (const {geometry} of Object.values(pieces)) geometry.dispose(); disposeAssetRoots(Object.values(made).map(({root}) => root)); booth.dispose(); }
    return {report, pictures};
  } finally { for (const stage of stages) stage.dispose(); shop.close(); }
}
