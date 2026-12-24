// The figure of `examples/moving-figure` without its page: a press on it while it moves is one on the still figure of its file, and
// what moves it goes with it however it is stroked, made again or made coarser. `MESH_EDIT` names the real editor, or its
// WebAssembly was built. What a page makes of it is `scripts/moving-figure-browser.mjs`.
import {deepEqual, equal, ok} from 'node:assert/strict';
import {createHash} from 'node:crypto';
import test from 'node:test';
import {Raycaster, Vector3} from 'three';
import {createAssetAnimator} from '@this-rs/3d/asset-animation';
import {POSITION_MORPH_PROFILE, createAssetCatalog} from '@this-rs/3d/assets';
import {loadAssetGlb} from '@this-rs/3d/assets/three';
import {cookFigureGlb} from '@this-rs/3d/figure-asset';
import {applyStackRequest} from '@this-rs/3d/mesh-authoring';
import {createSculpt} from '@this-rs/3d/sculpt';
import {evenSource} from '../examples/detailed-figure/cook.mjs';
import {CUTS, FEWER, RIG as BUST, STROKES, articulate, bonesAt, reopen} from '../examples/moving-figure/figure.mjs';
import {still} from '../examples/moving-figure/play.mjs';
import {CLIPS, RIG, bendAt, moved, tubeOf} from '../support/bent-tube.mjs';
import {openEditor} from '../support/mesh-editor.mjs';

const digest = bytes => createHash('sha256').update(bytes).digest('hex'), open = async bytes => loadAssetGlb(await createAssetCatalog([{id: 'one', bytes, sha256: digest(bytes), license: 'CC0-1.0', provenance: 'moving-figure.test.mjs'}], {}, POSITION_MORPH_PROFILE), 'one');

test('a place that is pressed on a figure that has moved is where its file has it, and so is the way of a pull', async () => {
  const {scene: root, animations} = await open(cookFigureGlb({mesh: tubeOf(48)}, {rig: RIG, clips: CLIPS, name: 'tube'}).bytes), animator = createAssetAnimator(root, animations, {approvedNames: ['bend']}); animator.play('bend', {atTick: 0, loop: true});
  root.position.set(2, 1, -3); root.rotation.set(.3, 1.1, -.4); root.scale.setScalar(1.7);
  let far = 0, turned = 0, count = 0;
  for (const tick of [0, 9, 15, 24, 45]) {
    animator.sample(tick); root.updateMatrixWorld(true);
    for (let k = 0; k < 24; k++) {
      // From all around, at the middle of the tube where that has gone: along the way that it is seen from.
      const angle = 2 * Math.PI * k / 24, aim = root.localToWorld(new Vector3(...moved([0, .3 * Math.sin(5 * k), 0], bendAt(tick)))), from = aim.clone().add(new Vector3(9 * Math.cos(angle), 2, 9 * Math.sin(angle)));
      const [hit] = new Raycaster(from, aim.clone().sub(from).normalize()).intersectObject(root, true); if (!hit) continue;
      const {place, point, way} = still(hit), back = p => root.localToWorld(new Vector3(...moved(p.toArray(), bendAt(tick))));
      equal(point, hit.point); far = Math.max(far, back(place).distanceTo(hit.point)); count++;
      // A pull of a hundredth of a millimetre, there and back by the formula; a shape that swells is told as the bones have it.
      if (bendAt(tick).swollen < 1e-9) { const pull = new Vector3(3e-6, -7e-6, 6e-6), gone = back(place.clone().add(way(pull))).sub(back(place)); turned = Math.max(turned, gone.sub(pull).length() / pull.length()); }
    }
  }
  ok(count > 100 && far < 1.7 * 1e-3 && turned < .05, JSON.stringify({count, far, turned}));
});

const {edit} = await openEditor(), read = answer => JSON.parse(typeof answer === 'string' ? answer : new TextDecoder().decode(answer));
test('a bust that looks about has its bones and its shapes with it, stroked one by one, all at once, or made coarser', async () => {
  const bytes = articulate(await evenSource(edit)), {body, cook} = reopen(bytes), figure = await createSculpt(body, {edit, levels: [CUTS.live], cook}), bones = BUST.bones.map(({name}) => name);
  deepEqual([Object.keys(body.mesh.groups).sort(), Object.keys(body.mesh.shapes).sort(), figure.levels], [[...bones].sort(), ['brows', 'cheeks'], [{cuts: 1, triangles: 12552}]]);
  for (const stroke of STROKES) await figure.stroke(stroke);
  // By its journal it is the very same file, to the byte: nothing is rounded on the way to the editor and back.
  const again = await createSculpt(body, {edit, levels: [CUTS.live], cook, journal: JSON.parse(JSON.stringify(figure.journal()))}), [one] = await figure.cook(0), [other] = await again.cook(0);
  equal(other.sha256, one.sha256); equal(one.sha256, digest(one.bytes));
  // A stroke moves points: what each goes with is what it went with. Cut finer, that is as smooth as the surface: near the formula.
  const flat = (await createSculpt(body, {edit, levels: [CUTS.live], cook})).document(0), stroked = figure.document(0); deepEqual([stroked.groups, stroked.shapes], [flat.groups, flat.shapes]);
  let sum = 0; flat.positions.forEach((p, i) => { const told = bonesAt(p); for (const name of bones) sum += Math.abs(flat.groups[name][i] - told[name]) / flat.positions.length; }); ok(sum < .02, 'off the formula by ' + sum);
  // Made coarser, each point goes with the bones of the nearest place that there was.
  const {mesh: fewer} = read(await edit(applyStackRequest([{op: 'decimate', triangles: FEWER.far}, {op: 'transfer'}], {mesh: stroked}))), {scene: root} = await open(cook(fewer));
  ok(fewer.faces.length <= FEWER.far && fewer.faces.length > .9 * FEWER.far); deepEqual(Object.keys(fewer.groups).sort(), [...bones].sort());
  fewer.positions.forEach((_, i) => { const sum = bones.reduce((all, name) => all + fewer.groups[name][i], 0); ok(Math.abs(sum - 1) < 1e-6, `point ${i} goes with ${sum}`); });
  const nearest = (p, list) => { let least = Infinity, at = -1; list.forEach((q, k) => { const far = (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2; if (far < least) { least = far; at = k; } }); return at; };
  let off = 0; for (let i = 0; i < fewer.positions.length; i += 7) { const k = nearest(fewer.positions[i], stroked.positions); for (const name of bones) off = Math.max(off, Math.abs(fewer.groups[name][i] - stroked.groups[name][k])); } ok(off < .15, 'off its neighbour by ' + off);
  let parts = 0; root.traverse(o => { if (o.isSkinnedMesh) { parts++; deepEqual([o.skeleton.bones.length, Object.keys(o.morphTargetDictionary).sort()], [5, ['brows', 'cheeks']]); } }); equal(parts, 2);
});
