import assert from 'node:assert/strict';
import {captureOpticsScene, mountThreeOptics} from '@this-rs/3d/optics/three';
import {validateGpuOpticsScene} from '@this-rs/3d/optics/gpu';
import {Bone, BoxGeometry, BufferAttribute, Group, MeshBasicMaterial, Skeleton, SkinnedMesh, Vector3, type DirectionalLight, type Object3D, type WebGLRenderer} from 'three';
import {createTileStage} from '@this-rs/3d/cell-three';
import {createLatticeView, type LatticeView} from '@this-rs/3d/lattice-three';
import {createSpringLattice, ropeLattice} from '@this-rs/3d/spring-lattice';
import {tileMesh} from '@this-rs/3d/cell-tiles';
import {buildSceneV2, type MountedSceneOptions} from '@this-rs/3d/scene-v2';
import {createClearBodies, flatFaces, type ClearBodies, type ClearMesh} from '@this-rs/3d/clear-bodies';
import {createCaustics, type Caustics} from '@this-rs/3d/caustics';
import {sampleCinematic} from '@this-rs/3d/cinematic';
import {createCinematicBinding, type CinematicThreeState} from '@this-rs/3d/cinematic/three';
import {createAssetCatalog} from '@this-rs/3d/assets';
import {expandGlb, GLB_EXPANDED, type GlbExpandReport} from '@this-rs/3d/glb-expand';
import {importGlb, type GlbImportReport} from '@this-rs/3d/glb-import';
import {createHash} from 'node:crypto';
import {boundFigures, createScenePickRegistry, pickSceneObject, projectScenePoint, rayFromClientPoint, type SceneProjection, type SceneClientRay} from '@this-rs/3d/three';

const model=validateGpuOpticsScene({version:'2', nodes:[{id:'bead',primitive:{kind:'sphere'}}]});
const qualityView=buildSceneV2(model,{quality:'high'});
try {
  assert.deepEqual(captureOpticsScene(qualityView,model),model);
  assert.equal(typeof mountThreeOptics,'function');
} finally { qualityView.dispose(); }

const view = buildSceneV2({version: '2', camera: {kind: 'orthographic', position: [0,0,5]},
  nodes: [{id: 'interface-knob', primitive: {kind: 'box'}}]});
try {
  const items: ReadonlyMap<string, Object3D> = view.objects;
  const pointer = {clientX: 130, clientY: 75, rect: {left: 30, top: 25, width: 200, height: 100}};
  const css: SceneProjection | null = projectScenePoint(view.camera, [0,0,0], pointer.rect);
  assert.ok(css);
  assert.deepEqual([css.clientX,css.clientY],[pointer.clientX,pointer.clientY]);
  const ray: SceneClientRay | null = rayFromClientPoint(view.camera,{...css,rect:pointer.rect});
  assert.ok(ray);
  assert.deepEqual(ray.direction.map(v=>v||0),[0,0,-1]);
  // Reject malformed tuple at the package declaration as well as runtime.
  if (false) {
    // @ts-expect-error a world point needs all three coordinates
    projectScenePoint(view.camera,[0,0],pointer.rect);
  }
  const hit = pickSceneObject(view.camera, items, pointer);
  assert.ok(hit);
  assert.equal(hit.id, 'interface-knob');
  assert.ok(hit.distance >= 0);
  assert.ok(hit.point.every(Number.isFinite));
  const knob = items.get('interface-knob');
  assert.ok(knob);
  const registry = createScenePickRegistry(view.scene);
  const release: () => boolean = registry.register('stable-knob', knob);
  assert.equal(pickSceneObject(view.camera, registry, pointer)?.id, 'stable-knob');
  assert.equal(release(), true);
  assert.equal(pickSceneObject(view.camera, registry, pointer), null);
} finally {
  view.dispose();
}
{
  // A figure of the host's own, that its bone takes three metres away: it is looked for there.
  const shape = new BoxGeometry(1, 1, 1), points = shape.getAttribute('position').count, bone = new Bone();
  shape.setAttribute('skinIndex', new BufferAttribute(new Uint8Array(4 * points), 4));
  shape.setAttribute('skinWeight', new BufferAttribute(Float32Array.from({length: 4 * points}, (_, k) => k % 4 ? 0 : 1), 4));
  const figure = new SkinnedMesh(shape, new MeshBasicMaterial()), place = new Group().add(figure, bone);
  figure.bind(new Skeleton([bone]));
  const bound: Group = boundFigures(place);
  assert.equal(bound, place);
  for (const away of [0, 3]) {
    bone.position.x = away; place.updateMatrixWorld(true);
    assert.ok(figure.boundingSphere && figure.boundingSphere.center.distanceTo(new Vector3(away, 0, 0)) < 1e-6);
  }
}
{
  // A scene that shares fewer particles than its emitters ask for.
  const crowded = buildSceneV2({version: '2', nodes: [{id: 'floor', primitive: {kind: 'box'}}], effectLimits: {maxParticles: 60}, effects: [
    {id: 'smoke', kind: 'particles', rate: 40, lifetime: 1}, {id: 'sparks', kind: 'particles', rate: 50, lifetime: 1, priority: 2}]});
  try { assert.deepEqual(crowded.effects?.quota, [{id: 'smoke', requested: 40, granted: 10}, {id: 'sparks', requested: 50, granted: 50}]); } finally { crowded.dispose(); }
  const stage = buildSceneV2({version: '2', nodes: [{id: 'door', primitive: {kind: 'box'}}]});
  try {
    const cinematic = {format: 'this.cinematic/1' as const, duration: 1, tracks: [
      {type: 'node' as const, node: 'door', keys: [{at: 0, position: [0, 0, 0] as [number, number, number]}, {at: 1, position: [0, 2, 0] as [number, number, number]}]},
      {type: 'camera' as const, keys: [{at: 0, position: [0, 1, 6] as [number, number, number], lookAt: {node: 'door'}}]},
    ]};
    const binding = createCinematicBinding(cinematic, stage);
    const saved: CinematicThreeState = binding.capture();
    binding.apply(sampleCinematic(cinematic, 0.5));
    assert.equal(stage.objects.get('door')?.position.y, 1);
    binding.restore(saved);
    assert.equal(stage.objects.get('door')?.position.y, 0);
  } finally {
    stage.dispose();
  }
}
{
  // A triangle as the meshopt codec packs it, expanded with the decoder of the installed Three, then turned from a left-handed frame.
  const stream = Buffer.from('oAAAAAE8AAAAgH8AAAEMAAAA/wEMAAAAfgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==', 'base64'), codec = 'EXT_meshopt_compression';
  const json = Buffer.from(JSON.stringify({asset: {version: '2.0'}, scene: 0, scenes: [{nodes: [0]}], nodes: [{mesh: 0}], extensionsUsed: [codec], extensionsRequired: [codec],
    buffers: [{byteLength: stream.length}, {byteLength: 36, extensions: {[codec]: {fallback: true}}}],
    bufferViews: [{buffer: 1, byteLength: 36, byteStride: 12, extensions: {[codec]: {buffer: 0, byteLength: stream.length, byteStride: 12, count: 3, mode: 'ATTRIBUTES'}}}],
    accessors: [{bufferView: 0, componentType: 5126, type: 'VEC3', count: 3, min: [0, 0, 0], max: [2, 1, 0]}], meshes: [{primitives: [{attributes: {POSITION: 0}}]}]}));
  const text = (json.length + 3) & ~3, data = (stream.length + 3) & ~3, packed = new Uint8Array(28 + text + data), view = new DataView(packed.buffer);
  [0x46546c67, 2, packed.length, text, 0x4e4f534a].forEach((value, i) => view.setUint32(4 * i, value, true));
  packed.fill(32, 20, 20 + text); packed.set(json, 20); view.setUint32(20 + text, data, true); view.setUint32(24 + text, 0x004e4942, true); packed.set(stream, 28 + text);
  const approve = (bytes: Uint8Array) => createAssetCatalog([{id: 'corner', bytes, sha256: createHash('sha256').update(bytes).digest('hex'), license: 'CC0-1.0', provenance: 'Written in this consumer'}]);
  await assert.rejects(approve(packed), /extensions are not supported/);
  const {bytes, report}: {bytes: Uint8Array; report: GlbExpandReport} = await expandGlb(packed);
  assert.deepEqual([report.changed, report.streams, report.removed], [true, 1, [GLB_EXPANDED[0]]]);
  const turned: {bytes: Uint8Array; report: GlbImportReport} = importGlb(bytes, {mirror: 'x'});
  assert.equal(turned.report.mirror, 'x');
  assert.equal((await approve(turned.bytes)).metadata('corner')?.triangles, 1);
  await assert.rejects(expandGlb(packed, {decodedBytes: 35}), /expands to more than 35 bytes/);
}
{
  // A rope in a scene: it follows the lattice from tick to tick, and a piece that has left is drawn on its own.
  const spec = ropeLattice({dt: 1 / 240, gravity: [0, -9.81, 0], segments: 6, spacing: .1, mass: .02, stiffness: 300, damping: .1, pinned: [0]}), rope = createSpringLattice(spec), parent = new Group();
  const view: LatticeView = createLatticeView(spec, {material: new MeshBasicMaterial(), radius: .01, sides: 4});
  parent.add(view.object); view.tell(rope.checkpoint());
  for (let tick = 0; tick < 60; tick++) rope.step();
  view.tell(rope.checkpoint(), {by: [0, 0, 0]}); view.show(.5);
  const half = view.object.geometry.getAttribute('position').array[13]; view.show();
  assert.ok(half !== undefined && half !== view.object.geometry.getAttribute('position').array[13]);
  const piece = view.part({nodes: [5, 6], links: [5], places: [[0, 0, 0], [.1, 0, 0]]});
  parent.add(piece.object); assert.equal(parent.children.length, 2);
  view.dispose(); assert.equal(parent.children.length, 0);
}
{
  // Tiles of ground on a stage: one list of triangles for all of the same cells, put where the frame of the world says.
  const parent = new Group(), tiles = createTileStage({parent, material: (_cell, {level}) => new MeshBasicMaterial({color: level ? 0x88aa66 : 0x668844})});
  const make = (cell: [number, number], level: number) => {
    const tile = {cells: [2, 2] as [number, number], size: [8, 8] as [number, number], apron: 0, skirt: .5, quantum: 1 / 128, heights: new Float32Array(9)};
    return tiles.visual(cell, {tile, mesh: tileMesh(tile)}, {level});
  };
  const near = make([0, 0], 0), far = make([1, 0], 0), finer = make([1, 0], 1);
  tiles.show([0, 0], near.visual, [0, 0, 0]); tiles.show([1, 0], far.visual, [8, 0, 0]);
  assert.equal(near.visual.geometry.index, far.visual.geometry.index);
  tiles.swap([1, 0], finer.visual, far.visual, [8, 0, 0]); far.dispose();
  tiles.move([0, 0], near.visual, [-8, 0, 0]);
  assert.deepEqual(parent.children.map(child => child.position.x), [-8, 8]);
  assert.deepEqual([near.bytes.gpu, tiles.shared()], [(9 + 8) * 20, 0]);
  tiles.hide([0, 0], near.visual); tiles.hide([1, 0], finer.visual); near.dispose(); finer.dispose();
  assert.equal(parent.children.length, 0);
}
{
  // A block of glass under a lamp that is told to gather its light; what follows that light needs a page, and has its types.
  const faces = flatFaces(new BoxGeometry(2, 1, .5));
  assert.equal(faces.length, 6);
  assert.ok(Math.abs(faces.whole - 7) < 1e-6 && faces.every(({strays}) => strays < 1e-6));
  const built = buildSceneV2({version: '2', nodes: [{id: 'block', primitive: {kind: 'box'}, material: 'glass', castsShadow: true}], materials: [{id: 'glass', transmission: 1, ior: 1.5}],
    lights: [{kind: 'directional', direction: [0, -1, 0], castsShadow: true, shadow: {caustics: true}}]});
  const follow = (renderer: WebGLRenderer, lamp: DirectionalLight, meshes: ClearMesh[]): [Caustics, ClearBodies] =>
    [createCaustics(renderer, built.scene, lamp, meshes, {size: 512}), createClearBodies(renderer, built.scene, built.camera, meshes, {facets: 32})];
  const way: MountedSceneOptions = {light: 'followed', facets: 32};
  assert.deepEqual([typeof follow, way.light], ['function', 'followed']);
  // @ts-expect-error there are three ways of drawing them: Three's own, that one, and 'traced'
  const other: MountedSceneOptions = {light: 'drawn'};
  assert.ok(other); built.dispose();
}
console.log('Installed strict TypeScript visual consumer: SceneV2 and picking through optional Three.js.');
