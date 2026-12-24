// The figure of `examples/detailed-figure` made with the real editor, without a page: `MESH_EDIT` names its binary, or its
// WebAssembly was built. What a page makes of it is `scripts/detailed-figure-browser.mjs`.
import {deepEqual, equal, notEqual, ok} from 'node:assert/strict';
import test from 'node:test';
import {createAssetCatalog} from '@this-rs/3d/assets';
import {createSculpt} from '@this-rs/3d/sculpt';
import {validateSceneV2} from '@this-rs/3d/scene-schema';
import {cookFigure, evenSource} from '../examples/detailed-figure/cook.mjs';
import {STROKES, start} from '../examples/detailed-figure/figure.mjs';
import {openEditor} from '../support/mesh-editor.mjs';

const {edit} = await openEditor(), digests = ({parts}) => parts.map(({sha256}) => sha256);
const box = positions => [0, 1, 2].map(k => positions.reduce(([low, high], p) => [Math.min(low, p[k]), Math.max(high, p[k])], [Infinity, -Infinity]));

test('two thousand triangles become two hundred thousand of another figure, by reference and within the budgets of a page', async () => {
  const made = await cookFigure(edit), {figure, far, medium, near} = made, before = box(start().positions), after = box(figure.document(2).positions);
  deepEqual([start().faces.length, figure.document(0).faces.length, far.triangles, medium.triangles, near.triangles, near.parts.length], [2006, 12552, 12552, 50208, 200832, 6]);
  // Horns: taller by a quarter of a metre, on the same neck, and no deeper than a curl.
  ok(after[1][1] - before[1][1] > .2 && Math.abs(after[1][0] - before[1][0]) < .02 && Math.abs(after[2][1] - before[2][1]) < .05, JSON.stringify({before, after}));
  // The same again, to the byte, from the same strokes.
  const again = await cookFigure(edit, ['far', 'medium']);
  deepEqual([digests(again.far), digests(again.medium)], [digests(far), digests(medium)]);
  // All the levels in one catalogue, and a document of eight nodes that has none of their points.
  const rows = Object.entries({near, medium, far}).flatMap(([name, {parts}]) => parts.map((part, k) => ({id: `${name}-${k}`, ...part, license: 'CC0-1.0', provenance: 'detailed-figure.test.mjs'})));
  const assetCatalog = await createAssetCatalog(rows), scene = {version: '2', nodes: rows.map(({id}) => ({id, asset: id}))};
  validateSceneV2(scene, {assetCatalog});
  equal(assetCatalog.list().reduce((sum, {id}) => sum + assetCatalog.metadata(id).triangles, 0), 12552 + 50208 + 200832);
  ok(JSON.stringify(scene).length < 512 && rows.reduce((sum, {bytes}) => sum + bytes.length, 0) < 5.5e6);
});

test('a stroke of the real editor is taken back and made again to the byte, and one that touches nothing is made nowhere', async () => {
  const figure = await createSculpt(await evenSource(edit), {edit, levels: [0, 1], keep: 1}), seen = async () => [await figure.cook(0), await figure.cook(1)].flat().map(({sha256}) => sha256).join(), known = [await seen()];
  // The four that draw a horn out.
  for (const stroke of STROKES.slice(61, 65)) { await figure.stroke(stroke); known.push(await seen()); }
  equal(new Set(known).size, 5);
  for (let k = 3; k >= 0; k--) { await figure.undo(); equal(await seen(), known[k], 'back to ' + k); }
  for (let k = 1; k <= 4; k++) { await figure.redo(); equal(await seen(), known[k], 'on to ' + k); }
  await figure.stroke({op: 'sculpt', brush: 'inflate', center: [9, 9, 9], radius: .1, strength: .1}).then(() => ok(false), error => ok(/ne touche aucun sommet/.test(error.message), error.message));
  equal(await seen(), known[4]);
  // What a stroke would make is told without a mark on the figure.
  const {document} = await figure.preview(STROKES[0], {level: 1});
  notEqual(JSON.stringify(document.positions), JSON.stringify(figure.document(1).positions)); equal(await seen(), known[4]);
});
