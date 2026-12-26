// A figure that moves, from a fresh install and through public entry points only: a pennant with two bones, a shape and a clip is
// made, taken apart, edited by strokes of an editor of this host's own, and shown again while it waves. No page, no network.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {Vector3, type SkinnedMesh} from 'three';
import {createAssetAnimator, type AssetAnimator} from '@this-rs/3d/asset-animation';
import {createAssetRevisions, type AssetMover} from '@this-rs/3d/asset-revisions';
import {POSITION_MORPH_PROFILE, assetLevels, createAssetCatalog, type AssetCatalog} from '@this-rs/3d/assets';
import {MOST_BONES, cookFigureGlb, openFigure, type Figure, type FigureBody, type FigureSurface} from '@this-rs/3d/figure-asset';
import type {PoseClip, Rig} from '@this-rs/3d/pose-graph';
import {buildSceneV2WithAssets} from '@this-rs/3d/scene-v2';
import {createSculpt, type SculptStroke} from '@this-rs/3d/sculpt';

const turn = (angle: number): [number, number, number, number] => [0, 0, Math.sin(angle / 2), Math.cos(angle / 2)];
const rig: Rig = {bones: [{name: 'staff', rest: {position: [0, 0, 0], rotation: [0, 0, 0, 1]}}, {name: 'tail', parent: 'staff', rest: {position: [1, 0, 0], rotation: [0, 0, 0, 1]}}]};
const wave: PoseClip = {length: 60, loop: true, keys: [0, 15, 45, 60].map((tick, k) => ({tick, pose: {tail: {rotation: turn([0, .6, -.6, 0][k]!)}}, morphs: {full: [0, 1, 0, 0][k]!}}))};
/** A strip of cloth two metres long, of so many squares, that goes from one bone to the other in its middle. */
function pennant(squares: number): {mesh: FigureSurface} {
  const places = Array.from({length: 2 * (squares + 1)}, (_, k): [number, number, number] => [2 * Math.floor(k / 2) / squares, k % 2 ? .3 : -.3, 0]), share = places.map(([x]) => Math.min(1, Math.max(0, x - .5)));
  return {mesh: {positions: places, faces: Array.from({length: squares}, (_, k) => [[2 * k, 2 * k + 2, 2 * k + 3], [2 * k, 2 * k + 3, 2 * k + 1]]).flat().map(vertices => ({vertices: vertices as [number, number, number], material: 0})),
    groups: {staff: share.map(v => 1 - v), tail: share}, shapes: {full: places.map(([x]): [number, number, number] => [0, 0, .2 * Math.sin(Math.PI * x / 2)])}}};
}
const cook = (squares: number): Uint8Array => cookFigureGlb(pennant(squares), {rig, clips: {wave}, name: 'pennant'}).bytes, bytes = cook(16);

// Taken apart, and put together as it was: the same file.
const figure: Figure = openFigure(bytes), body: FigureBody = figure.bodies[0]!;
assert.deepEqual([body.name, body.bones, body.shapes, figure.joints, figure.clips, body.mesh.faces.length, MOST_BONES], ['pennant', ['staff', 'tail'], ['full'], ['staff', 'tail'], ['wave'], 32, 4]);
assert.deepEqual(figure.with({pennant: body}).bytes, bytes);
assert.throws(() => openFigure(bytes.slice(0, 60)), /GLB|asset/i);
assert.throws(() => figure.with({banner: body}), /no body is called banner/);

// An editor that knows one brush, as text in and text out: whoever runs the Rust one has the same words with it.
const edit = async (request: string): Promise<string> => {
  const {mesh, operation: {ops}} = JSON.parse(request) as {mesh: {positions: [number, number, number][]}, operation: {ops: {op: string, center?: [number, number, number], radius?: number, direction?: [number, number, number]}[]}};
  for (const {op, center, radius, direction} of ops) if (op === 'sculpt') mesh.positions = mesh.positions.map(p => Math.hypot(...p.map((v, k) => v - center![k]!)) < radius! ? p.map((v, k) => v + direction![k]!) as [number, number, number] : p);
  return JSON.stringify({mesh, journal: ops.map(({op}) => op), stats: {}});
};
const stroke: SculptStroke = {op: 'sculpt', brush: 'grab', center: [2, .3, 0], radius: .1, direction: [.4, .2, 0]};
const sculpt = await createSculpt(body, {edit, levels: [0], cook: mesh => figure.with({pennant: mesh}).bytes});
await sculpt.stroke(stroke);
const [made] = await sculpt.cook(0); assert.ok(made);

const digest = (file: Uint8Array): string => createHash('sha256').update(file).digest('hex');
const catalogOf = (near: Uint8Array, far = cook(4)): Promise<AssetCatalog> => createAssetCatalog([
  {id: 'pennant', bytes: near, sha256: digest(near), license: 'CC0-1.0', provenance: 'figure-consumer', lod: {levels: [{asset: 'pennant.far', from: 8}]}},
  {id: 'pennant.far', bytes: far, sha256: digest(far), license: 'CC0-1.0', provenance: 'figure-consumer'}], {}, POSITION_MORPH_PROFILE);
const catalog = await catalogOf(bytes);
assert.deepEqual(assetLevels(catalog, 'pennant').levels.map(({asset, triangles}) => [asset, triangles]), [['pennant', 32], ['pennant.far', 8]]);

// Shown twice, and replaced in the middle of its clip: it goes on at that moment, longer by a corner; undone, it is what it was.
const scene = {version: '2' as const, nodes: [{id: 'first', asset: 'pennant'}, {id: 'second', asset: 'pennant', position: [0, 2, 0] as [number, number, number]}]}, built = await buildSceneV2WithAssets(scene, {assetCatalog: catalog});
const animators = Object.fromEntries(['first', 'second'].map((id): [string, AssetAnimator] => { const {root, clips} = built.assets.get(id)!, animator = createAssetAnimator(root, clips, {approvedNames: ['wave']}); animator.play('wave', {atTick: 0, loop: true}); return [id, animator]; }));
const movers: Record<string, AssetMover> = animators, view = createAssetRevisions(built, scene, {assetCatalog: catalog, animators: movers});
/** Where the outer corner of the cloth is in the scene: the point that lies the furthest that way in the file. */
const corner = (id: string): Vector3 => {
  let place = new Vector3(), most = -Infinity;
  built.scene.updateMatrixWorld(true);
  built.assets.get(id)!.root.traverse(object => {
    const mesh = object as SkinnedMesh, rest = mesh.isSkinnedMesh ? mesh.geometry.getAttribute('position') : undefined;
    for (let k = 0; k < (rest?.count ?? 0); k++) if (rest!.getX(k) + rest!.getY(k) > most) { most = rest!.getX(k) + rest!.getY(k); place = mesh.localToWorld(mesh.getVertexPosition(k, new Vector3())); }
  });
  return place;
};
const sample = (tick: number): void => { for (const animator of Object.values(animators)) animator.sample(tick); };
sample(15); const before = corner('first');
const preview = await view.stage(await catalogOf(made.bytes)); assert.deepEqual(preview.changes.map(({asset, nodes}) => [asset, nodes]), [['pennant', ['first', 'second']]]);
view.commit(15);
// Drawn out by .4 along the cloth and .2 across it, turned with the tail by .6 radian: no sampling in between.
const pulled = corner('first').sub(before); assert.ok(Math.abs(pulled.length() - Math.hypot(.4, .2)) < 1e-5 && Math.abs(Math.atan2(pulled.y, pulled.x) - Math.atan2(.2, .4) - .6) < 1e-5, JSON.stringify(pulled));
sample(40); const later = corner('second'); view.undo(40); assert.ok(corner('second').distanceTo(later) > .3);
sample(75); assert.ok(corner('first').distanceTo(before) < 1e-6);
// A cloth that waves otherwise is another figure: refused by the name of its clip.
const stiff: PoseClip = {...wave, keys: wave.keys.map(key => ({...key, pose: {tail: {rotation: turn(.1)}}}))}, other = cookFigureGlb(pennant(8), {rig, clips: {wave: stiff}, name: 'pennant'}).bytes;
await assert.rejects(view.stage(await catalogOf(other, cookFigureGlb(pennant(4), {rig, clips: {wave: stiff}, name: 'pennant'}).bytes)), /clip wave/);
view.dispose(); built.dispose();
console.log('Figure consumer: a pennant of 32 triangles was made, taken apart, stroked and replaced while it waved.');
