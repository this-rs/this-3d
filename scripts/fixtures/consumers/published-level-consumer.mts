// A published level, from source to checkpoint, through public entry points
// only and from a fresh install: compositions -> level pack with a shared
// texture -> World -> commands -> journal -> restore and replay, then two
// controlled faults. No Three, no file, no network.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createAssetCatalog} from '@this-rs/3d/assets';
import {COMPOSITION_FORMAT, createCompositionLibrary, type CompositionManifest} from '@this-rs/3d/compositions';
import {createIncrementalLevelPackCooker, loadPackedLevel, SHARED_TEXTURE_LEVEL_PACK_FORMAT,
  type LevelPackResources} from '@this-rs/3d/level-pack';
import {loadPackedLevel as loadInBrowserToo} from '@this-rs/3d/level-pack/load';
import {importGlb, GLB_IMPORT_FORMAT, type GlbImportReport} from '@this-rs/3d/glb-import';
import {describeEntities, despawnEntities, resolveNodePoses, spawnEntities, type EntityRecord} from '@this-rs/3d/entities';
import {createModuleHost, MODULE_API, type ModuleDefinition} from '@this-rs/3d/modules';
import {followPath, frameOf, jumpReach, planPath, steerAlong, validatePath, type PathResult, type Steering, type WalkerState} from '@this-rs/3d/navigation';
import {buildNavmesh, findPath, nearestOnNavmesh, validateRoute, type Navmesh, type NavmeshRoute} from '@this-rs/3d/navmesh';
import {blendPoses, rootMotionDelta, type Pose} from '@this-rs/3d/pose-blend';
import {GRAPH_FORMAT, admitPoseGraph, advanceGraph, decodeGraphState, encodeGraphState, initialGraphState, poseOf, replayGraph,
  resolveRigPose, retargetClip, retargetMotion, samplePoseClip, type GraphStateValue, type PoseClip, type PoseGraphDocument, type Rig} from '@this-rs/3d/pose-graph';
import {bindPose, poseClipFromAnimation} from '@this-rs/3d/pose-three';
import {createInputHost, type InputVerdict} from '@this-rs/3d/prediction';
import {describeNodeRoles, primitiveCollider} from '@this-rs/3d/scene-primitives';
import {createSessionHost, createViewClient, decodeMessage, documentDigest, encodeMessage, recordInjections, replayInjections, stateDigest,
  NET_VERSION, type Codec, type HostVerdict, type InjectionTrace, type NetMessage, type ViewedEntity} from '@this-rs/3d/session';
import {createCellResidency, type CellChange} from '@this-rs/3d/cell-residency';
import {createCellPublisher, type CellView} from '@this-rs/3d/cell-publication';
import {createThinFilm2D, THIN_FILM_FORMAT, type ThinFilmReceipt} from '@this-rs/3d/thin-film';
import {createFocusRing, projectAnchors, UI_MIN_TARGET, type FocusDescription, type FocusEvent, type UiAnchor} from '@this-rs/3d/ui-anchors';
import {createAnchorMirror} from '@this-rs/3d/ui-mirror';
import {createExplorer, type Explorer} from '@this-rs/3d/explorer';
import {planets, stars, equatorialFrame} from '@this-rs/3d/celestial';
import {lightSpectrum} from '@this-rs/3d/light-spectrum';
import {lunarSky, observerFrame, type LunarSky} from '@this-rs/3d/lunar-sky';
import {lunarGLSL} from '@this-rs/3d/lunar-shader';
import {createCatchment} from '@this-rs/3d/catchment';
import {hydrometeor} from '@this-rs/3d/hydrometeors';
import {hailJourney} from '@this-rs/3d/hail';
import {hailImpact} from '@this-rs/3d/material-impact';
import {createAudioOutput} from '@this-rs/3d/audio-output';
import {sampleSpatialAudio} from '@this-rs/3d/spatial-audio';
import {createInputActionSampler} from '@this-rs/3d/input-actions';
import {createWorld, type BodyWrench, type HostSpawn, type Intent, type TickReceipt, type WorldDocument,
  type VisibleState, type WorldSnapshot} from '@this-rs/3d/world';
import type {AssetRevisionPreview} from '@this-rs/3d/asset-revisions';

assert.throws(() => import.meta.resolve('three'), {code: 'ERR_MODULE_NOT_FOUND'});

// Nadir's sky and water are available to a headless host.
{
  const sky: LunarSky = lunarSky(1, 0);
  assert.equal(sky.lunarTransmission, 1);
  assert.equal(planets(1, 0).length, 7);
  assert.equal(stars[0]!.name, 'Sirius');
  assert.equal(equatorialFrame(1, 0, observerFrame(48, 2)).length, 9);
  assert.ok(lightSpectrum(sky).lunarTint[0] > 0);
  assert.ok(sky.fraction > .99 && sky.moonlight > 0 && sky.tide.height > 0);
  assert.equal(lunarSky(1, 12).moonlight, 0);
  assert.match(lunarGLSL, /vec3 lunarDiscs\(/);
  const basin = createCatchment({nx: 1, nz: 1, dx: 1, bed: 0});
  basin.advance(60, {rain: 60});
  assert.ok(Math.abs(basin.ledger().input - .001) < 1e-12);
  assert.ok(hydrometeor('rain', .004).speed > hydrometeor('snow', .004).speed);
  const {ground} = hailJourney({base: 5000, top: 9500, freezing: 1030, updraft: 29, supercooled: 1});
  assert.ok(ground && hailImpact(ground, 'water').rebound === 0);
}

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

// --- Source ---------------------------------------------------------------
// A 2 x 2 RGB PNG with a stored (uncompressed) image block, and a quad that embeds it.
function png(shade: number): Buffer {
  const crcTable = Array.from({length: 256}, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (bytes: Uint8Array): number => {
    let c = 0xffffffff;
    for (const byte of bytes) c = (crcTable[(c ^ byte) & 255] ?? 0) ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer): Buffer => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]), out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc(body), 8 + data.length);
    return out;
  };
  const raw = Buffer.from([0, shade, 20, 40, 60, 80, shade, 0, 90, shade, 10, 30, 50, 70]);
  let a = 1, b = 0;
  for (const byte of raw) { a = (a + byte) % 65521; b = (b + a) % 65521; }
  const stored = Buffer.concat([Buffer.from([0x78, 0x01, 0x01, raw.length, 0, 255 - raw.length, 255]), raw, Buffer.alloc(4)]);
  stored.writeUInt32BE(((b << 16) | a) >>> 0, stored.length - 4);
  const header = Buffer.alloc(13);
  header.writeUInt32BE(2, 0);
  header.writeUInt32BE(2, 4);
  header[8] = 8;
  header[9] = 2;
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header), chunk('IDAT', stored), chunk('IEND', Buffer.alloc(0))]);
}
function quad(id: string, width: number, image: Buffer) {
  const views: {buffer: 0; byteOffset: number; byteLength: number}[] = [], sections: Buffer[] = [];
  let size = 0;
  const view = (bytes: Buffer): number => {
    views.push({buffer: 0, byteOffset: size, byteLength: bytes.length});
    const padded = Buffer.alloc((bytes.length + 3) & ~3);
    bytes.copy(padded);
    sections.push(padded);
    size += padded.length;
    return views.length - 1;
  };
  const floats = (values: number[]): Buffer => Buffer.from(new Float32Array(values).buffer);
  const position = view(floats([0, 0, 0, width, 0, 0, 0, 1, 0, width, 1, 0]));
  const picture = view(image);
  const uv = view(floats([0, 0, 1, 0, 0, 1, 1, 1]));
  const index = view(Buffer.from(new Uint16Array([0, 1, 2, 1, 3, 2]).buffer));
  const json = Buffer.from(JSON.stringify({asset: {version: '2.0'}, scene: 0, scenes: [{nodes: [0]}], nodes: [{mesh: 0}],
    meshes: [{primitives: [{attributes: {POSITION: 0, TEXCOORD_0: 1}, indices: 2, material: 0}]}],
    materials: [{pbrMetallicRoughness: {baseColorTexture: {index: 0}}}], textures: [{source: 0}],
    images: [{bufferView: picture, mimeType: 'image/png'}],
    accessors: [
      {bufferView: position, componentType: 5126, count: 4, type: 'VEC3', min: [0, 0, 0], max: [width, 1, 0]},
      {bufferView: uv, componentType: 5126, count: 4, type: 'VEC2'},
      {bufferView: index, componentType: 5123, count: 6, type: 'SCALAR'}],
    bufferViews: views, buffers: [{byteLength: size}]}));
  const jsonLength = (json.length + 3) & ~3, bytes = Buffer.alloc(28 + jsonLength + size);
  bytes.writeUInt32LE(0x46546c67, 0);
  bytes.writeUInt32LE(2, 4);
  bytes.writeUInt32LE(bytes.length, 8);
  bytes.writeUInt32LE(jsonLength, 12);
  bytes.writeUInt32LE(0x4e4f534a, 16);
  bytes.fill(32, 20, 20 + jsonLength);
  json.copy(bytes, 20);
  bytes.writeUInt32LE(size, 20 + jsonLength);
  bytes.writeUInt32LE(0x004e4942, 24 + jsonLength);
  Buffer.concat(sections).copy(bytes, 28 + jsonLength);
  return {id, bytes, sha256: sha256(bytes), license: 'CC0-1.0', provenance: 'Original synthetic consumer quad'};
}

const crate: CompositionManifest = {format: COMPOSITION_FORMAT, id: 'crate', revision: 1,
  parameters: {size: {type: 'number', default: .6, min: .2, max: 2}},
  nodes: [{id: 'box', primitive: {kind: 'box', width: {param: 'size'}, height: {param: 'size'}, depth: {param: 'size'}}}],
  bodies: [{node: 'box', mode: 'dynamic', collider: 'exact', activation: 'host'}],
  modules: [{ref: 'stirrer', version: 1, config: {push: 3}}]};

type Script = {intents: {[tick: number]: Intent[]}; spawns: {[tick: number]: HostSpawn[]}; wrenches: {[tick: number]: BodyWrench[]}};
type Published = {text: string; script: Script; resources: LevelPackResources; planks: string; bodies: string[]};

async function publish(planksShade: number): Promise<Published> {
  const base: WorldDocument = {format: 'this.world/1', seed: 7, scene: {version: '2', title: 'Published yard', nodes: [
    {id: 'floor', position: [0, -.1, 0], primitive: {kind: 'box', width: 12, height: .2, depth: 12}},
    {id: 'scout', position: [-3, 0, 2], primitive: {kind: 'capsule', radius: .25, halfHeight: .4}},
    {id: 'sign', position: [2, 0, -3], asset: 'sign'},
    {id: 'board', position: [-2, 0, -3], asset: 'board'},
  ]}, simulation: {actors: [{id: 'scout', speed: 2, sight: 6}],
    bodies: [{id: 'floor', mode: 'fixed', shape: {kind: 'box', halfExtents: [6, .1, 6]}}]}};
  const library = createCompositionLibrary([crate]);
  const {document, instances, roles} = library.instantiate(base, [
    {name: 'north', composition: {id: 'crate', revision: 1}, placement: [0, 3, -1]},
    {name: 'south', composition: {id: 'crate', revision: 1}, placement: [0, 3, 1], parameters: {size: .9}},
  ]);
  const bodies = instances.flatMap(instance => instance.bodies);
  assert.deepEqual(bodies, ['north.box', 'south.box']);
  assert.deepEqual(instances.map(instance => instance.parameters['size']), [.6, .9]);
  assert.equal(roles.find(role => role.id === 'south.box')?.role, 'physical');
  // The roles returned for the instances are those the whole document gives the same nodes.
  assert.deepEqual(roles, describeNodeRoles(document).filter(role => /^(north|south)\./.test(role.id)));
  assert.deepEqual(describeNodeRoles(document).map(role => role.role), ['physical', 'actor', 'visual', 'visual', 'physical', 'physical']);
  assert.deepEqual(primitiveCollider({kind: 'box', width: .9, height: .9, depth: .9}), {kind: 'box', halfExtents: [.45, .45, .45]});

  const planks = png(planksShade), assets = [quad('sign', 1, planks), quad('board', 2, planks)];
  const cooker = createIncrementalLevelPackCooker();
  const report = await cooker.cook([{id: 'yard', document}], {assetCatalog: await createAssetCatalog(assets),
    format: SHARED_TEXTURE_LEVEL_PACK_FORMAT});
  assert.ok(report.resources);
  // The command script is plain data, published next to the pack.
  const script: Script = {intents: {}, spawns: {}, wrenches: {}};
  for (let tick = 0; tick < 60; tick++) script.intents[tick] = [{actor: 'scout', observedAt: tick, move: [1, 0]}];
  script.spawns[10] = [{body: 'north.box', atTick: 10}];
  script.spawns[12] = [{body: 'south.box', atTick: 12, position: [.2, 4, 1.1]}];
  script.wrenches[37] = [{body: 'north.box', atTick: 37, force: [40, 0, 0]}];
  return {text: report.text, script, resources: report.resources, planks: sha256(planks), bodies};
}

// --- Consumer -------------------------------------------------------------
// Everything below receives the pack text and the script, nothing else.
type Run = {journal: TickReceipt[]; final: WorldSnapshot; middle: WorldSnapshot; document: WorldDocument};
async function open(text: string) {
  const level = await loadPackedLevel(text, 'yard', {format: SHARED_TEXTURE_LEVEL_PACK_FORMAT});
  return {level, world: await createWorld(level.document, {assetCatalog: level.assetCatalog})};
}
type World = Awaited<ReturnType<typeof open>>['world'];
const stepScript = (world: World, script: Script, tick: number): TickReceipt =>
  world.step(script.intents[tick] ?? [], {spawns: script.spawns[tick] ?? [], wrenches: script.wrenches[tick] ?? []});
async function play(text: string, script: Script): Promise<Run> {
  const {level, world} = await open(text);
  try {
    let middle: WorldSnapshot | undefined;
    for (let tick = 0; tick < 60; tick++) {
      assert.equal(world.tick, tick);
      stepScript(world, script, tick);
      if (world.tick === 30) middle = world.checkpoint();
    }
    assert.ok(middle);
    return {journal: world.journal(), final: world.checkpoint(), middle, document: level.document};
  } finally { world.dispose(); }
}
const firstDivergence = (a: readonly TickReceipt[], b: readonly TickReceipt[]): number => {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    try { assert.deepEqual(a[i], b[i]); } catch { return i; }
  }
  return -1;
};

const published = await publish(200);
// The two assets share one texture, carried once.
assert.deepEqual(published.resources.textures.map(texture => [texture.sha256, texture.assets]), [[published.planks, ['board', 'sign']]]);
assert.ok(published.resources.bytes.stored < published.resources.bytes.assets);
const {level, world: probe} = await open(published.text);
assert.deepEqual(level.textures?.map(texture => texture.assets), [['board', 'sign']]);
assert.deepEqual(level.assetCatalog.list().map(asset => asset.id), ['board', 'sign']);
// The reserved crates are not in the world until the script gives birth to them.
assert.equal(probe.raycast({origin: [0, 6, -1], direction: [0, -1, 0], maxDistance: 20})?.id, 'floor');
// With `targets` a hit says which family it belongs to, and the types follow.
const family = probe.raycast({origin: [0, 6, -1], direction: [0, -1, 0], maxDistance: 20, targets: ['bodies', 'terrain']});
assert.equal(family?.kind, 'body');
const everyFamily = probe.overlapSphere({center: [0, 1, 0], radius: 40, targets: ['bodies', 'actors', 'terrain']});
assert.equal(everyFamily.hits.at(-1)?.kind, 'terrain');
for (const hit of everyFamily.hits) if (hit.kind === 'body') assert.ok(hit.parts.length > 0 && hit.mode.length > 0); else assert.equal(typeof hit.id, 'string');
const settled = probe.sweepBox({center: [0, 9, 9], halfExtents: [.1, .1, .1], direction: [0, -1, 0], maxDistance: 20, targets: ['terrain']});
assert.ok(settled && settled.kind === 'terrain' && settled.id === 'ground' && settled.normal !== null && settled.normal[1] > .99);
// A path for the scout across the empty yard, checked again by the validator.
const route: PathResult = planPath(probe, {grid: {origin: [-4, -4], cell: .5, width: 16, depth: 16},
  agent: {radius: .25, halfHeight: .4}, start: [2, 12], startHeight: 0, goal: [12, 4], maxStep: .3});
assert.equal(route.status, 'found');
if (route.status === 'found') {
  assert.equal(validatePath(probe, {grid: {origin: [-4, -4], cell: .5, width: 16, depth: 16}, agent: {radius: .25, halfHeight: .4},
    startHeight: 0, maxStep: .3}, route.path).valid, true);
  const steering: Steering = steerAlong(route.path, [-3, 0, 2]);
  assert.equal(steering.done, false);
  assert.equal(Math.hypot(...steering.move) > .99, true);
  // A declared link shortens the same query: one stride of cost 1 instead of the walk.
  const linked = planPath(probe, {grid: {origin: [-4, -4], cell: .5, width: 16, depth: 16}, agent: {radius: .25, halfHeight: .4},
    start: [2, 12], startHeight: 0, goal: [12, 4], maxStep: .3, links: [{from: [2, 12], to: [12, 4], cost: 1, toHeight: 0}],
    areas: [{from: [0, 0], to: [3, 3], factor: 4}]});
  assert.equal(linked.status === 'found' && linked.path.length === 2 && linked.path[1]?.link === 0 && Math.abs(linked.cost - 1) < 1e-9, true);

  // The same walk on the continuous surface: never longer than on the grid, plain data, checked by the world.
  const surface: Navmesh = buildNavmesh(level.document, {agent: {radius: .25, halfHeight: .4}, maxStep: .3, world: probe});
  const onSurface: NavmeshRoute = findPath(JSON.parse(JSON.stringify(surface)) as Navmesh, {start: [-3, 0, 2], goal: [2, 0, -2]});
  assert.equal(onSurface.status, 'found');
  if (onSurface.status === 'found') {
    assert.ok(onSurface.length <= route.cost + 1e-6 && onSurface.length >= Math.hypot(5, 4) - 1e-6);
    assert.equal(validateRoute(probe, surface, onSurface).valid, true);
    assert.equal(nearestOnNavmesh(surface, [-3, 0, 2])?.distance, 0);
    // A walker takes either kind of route; what it keeps between two ticks is data.
    const actor = level.document.simulation?.actors?.[0]?.id ?? 'none', kept: WalkerState = {};
    const first = followPath(probe, onSurface.path, {actor, radius: .25, speed: 2}, kept);
    assert.ok(first.status === 'walking' && first.jump === undefined && first.state.target === 1);
    // @ts-expect-error a link is a jump, a door, or nothing the walker knows.
    followPath(probe, onSurface.path, {actor, radius: .25, speed: 2, links: [{kind: 'ladder'}]});
  }
  assert.ok(jumpReach({speed: 3, jumpSpeed: 4}).distance > 2);
  assert.deepEqual(frameOf({position: [1, 2, 3], rotation: [0, 0, 0, 1]}).to([1, 2, 3]), [0, 0, 0]);
}
probe.dispose();

const first = await play(published.text, published.script), second = await play(published.text, published.script);
assert.equal(first.journal.length, 60);
assert.equal(firstDivergence(first.journal, second.journal), -1);
assert.deepEqual(second.final, first.final);
// The script did something: both crates were born and one was pushed.
assert.deepEqual(first.journal.flatMap(row => row.spawned ?? []).map(spawn => spawn.id), ['north.box', 'south.box']);
assert.equal(first.journal[37]?.wrenches?.[0]?.body, 'north.box');
assert.ok(first.journal.every(row => row.commands.length === 1));

// Cold replay from the journal alone, then restore at tick 30 and finish the script.
{
  const {world} = await open(published.text);
  for (const row of first.journal) {
    assert.deepEqual(world.step(row.commands, {wrenches: row.wrenches ?? [], despawns: row.despawns ?? [], spawns: row.spawns ?? []}), row);
  }
  assert.deepEqual(world.checkpoint(), first.final);
  world.dispose();
  const resumed = await createWorld(first.document, {assetCatalog: (await open(published.text)).level.assetCatalog, snapshot: first.middle});
  assert.equal(resumed.tick, 30);
  for (let tick = 30; tick < 60; tick++) assert.deepEqual(stepScript(resumed, published.script, tick), first.journal[tick]);
  assert.deepEqual(resumed.checkpoint(), first.final);
  resumed.dispose();
}

// Fault 1: one command changed at tick 37. The first divergent receipt is tick 37, not later.
{
  const tampered: Script = structuredClone(published.script);
  tampered.wrenches[37] = [{body: 'north.box', atTick: 37, force: [41, 0, 0]}];
  const other = await play(published.text, tampered);
  assert.equal(firstDivergence(first.journal, other.journal), 37);
  assert.notDeepEqual(other.final, first.final);
  // Removing the command is seen at the same place.
  const silent: Script = structuredClone(published.script);
  delete silent.wrenches[37];
  assert.equal(firstDivergence(first.journal, (await play(published.text, silent)).journal), 37);
}

// Fault 2: the last command of a batch is refused. Nothing of the batch is applied.
{
  const {world} = await open(published.text);
  for (let tick = 0; tick < 20; tick++) stepScript(world, published.script, tick);
  const before = world.checkpoint(), rows = world.journal().length;
  assert.throws(() => world.step([{actor: 'scout', observedAt: 20, move: [0, 1]}], {
    wrenches: [{body: 'south.box', atTick: 20, force: [0, 50, 0]}],
    spawns: [{body: 'ghost.box', atTick: 20}]}));
  assert.equal(world.tick, 20);
  assert.equal(world.journal().length, rows);
  assert.deepEqual(world.checkpoint(), before);
  // The world is still usable and still on the published trajectory.
  assert.deepEqual(stepScript(world, published.script, 20), first.journal[20]);
  world.dispose();
}

// A different texture is a different publication: same script, same physics, other resource identity.
{
  const repainted = await publish(90);
  assert.notEqual(repainted.planks, published.planks);
  assert.notEqual(repainted.text, published.text);
  const run = await play(repainted.text, repainted.script);
  assert.equal(firstDivergence(first.journal, run.journal), -1);
}

// --- The other entry points of the same install, typed and exercised once -----
{
  const {world} = await open(published.text);
  // The logic the crate manifest names by reference, supplied by this host.
  const stirrer: ModuleDefinition<{pushes: number}> = {api: MODULE_API, id: 'stirrer', version: 1,
    requires: ['pose', 'wrench:north.box'], budget: {commands: 1, stateBytes: 64},
    tick: ({tick, state}) => tick === 11
      ? {state: {pushes: (state?.pushes ?? 0) + 1}, wrenches: [{body: 'north.box', force: [0, 0, 5]}]}
      : {state}};
  const host = createModuleHost(world, {grants: {stirrer: ['pose', 'wrench:north.box']}});
  host.register(stirrer, {pushes: 0});
  for (let tick = 0; tick < 14; tick++) {
    const {receipt, modules} = host.step(published.script.intents[tick] ?? [], {spawns: published.script.spawns[tick] ?? []});
    assert.equal(receipt.tick, tick + 1);
    assert.deepEqual(modules.map(report => report.status), ['ok']);
  }
  assert.deepEqual(host.state('stirrer')?.state, {pushes: 1});
  assert.equal(world.journal()[11]?.wrenches?.[0]?.body, 'north.box');
  world.dispose();
  const queued = await open(published.text);
  const inputs = createInputHost(queued.world, {actors: ['scout'], maxLead: 4});
  const verdict: InputVerdict = inputs.submit({actor: 'scout', tick: 0, move: [1, 0]});
  assert.equal(verdict, 'accepted');
  assert.equal(inputs.submit({actor: 'scout', tick: 9, move: [1, 0]}), 'early');
  assert.equal(inputs.step().commands.length, 1);
  queued.world.dispose();
}
{
  // A session over bytes: greeting, a command, the receipt back, another run refused; faults from a trace.
  const {level, world} = await open(published.text);
  const document = await documentDigest(level.document);
  const session = createSessionHost(world, {actors: ['scout'], run: 'install-1', document, window: 4, history: 8});
  const net = recordInjections({seed: 5, latency: 1, loss: .5}), wire = net.link('scout:down');
  const connection = session.connect('peer', {actor: 'scout', send: bytes => { wire.send(world.tick, bytes); }});
  const say = (message: NetMessage): HostVerdict => connection.receive(encodeMessage(message));
  assert.equal(say({k: 'hello', document, from: 0}), 'welcome');
  assert.equal(say({k: 'cmd', run: 'install-1', command: {actor: 'scout', tick: 0, move: [1, 0]}}), 'accepted');
  assert.equal(say({k: 'cmd', run: 'install-0', command: {actor: 'scout', tick: 1, move: [1, 0]}}), 'run');
  assert.equal(connection.state, 'new');
  assert.equal(session.step().commands.length, 1);
  assert.equal(connection.receive(new TextEncoder().encode('{"v":1,"k":"hello"}')), 'version');
  const trace: InjectionTrace = JSON.parse(JSON.stringify(net.trace()));
  assert.equal(trace.channels['scout:down']?.length, 3);
  const again = replayInjections(trace).link('scout:down'), probe = encodeMessage({k: 'refuse', reason: 'run'});
  assert.deepEqual(trace.channels['scout:down'], [again.send(0, probe), again.send(0, probe), again.send(1, probe)]);
  assert.throws(() => again.send(1, probe), /exhausted/);
  const decoded = decodeMessage(probe);
  assert.ok(decoded.ok && decoded.message.v === NET_VERSION && decoded.message.k === 'refuse');
  world.dispose();
}
{
  // The authority publishes what anyone can read of its world and goes on from it; a viewer is told what lies around its actor.
  const {level, world} = await open(published.text), codec: Codec = 'compact';
  const document = await documentDigest(level.document), inbox: Uint8Array[] = [];
  const host = createSessionHost(world, {actors: ['scout'], run: 'install-2', document, areas: {cell: 8, reach: 1}, entities: ['scout'],
    rebuild: (visible: VisibleState) => createWorld(level.document, {visible, assetCatalog: level.assetCatalog})});
  host.step();
  const told: VisibleState = world.visible(), published_ = await host.keyframe();
  assert.deepEqual([published_.digest, host.keyTick, told.actors[0]?.id], [await stateDigest(told), 1, 'scout']);
  const viewer = createViewClient({document, codec, send: bytes => { link.receive(bytes); }}), link = host.connect('eye', {view: true, send: bytes => { inbox.push(bytes); }});
  link.look([told.actors[0]!.position[0], told.actors[0]!.position[2]]);
  viewer.tick(0); host.step();
  for (const bytes of inbox) viewer.receive(bytes, 0);
  const seen: ViewedEntity | undefined = viewer.entity('scout');
  assert.ok(seen && viewer.viewTick === 2 && Math.abs(seen.position[0] - host.world.pose('scout').position[0]) < .001);
  host.world.dispose();
}
{
  // Entities: the schema of the published document, a block birth and a block retirement.
  const {level, world} = await open(published.text);
  const records: EntityRecord[] = describeEntities(level.document);
  assert.deepEqual(records.filter(record => record.lifetime === 'host').map(record => record.id), published.bodies);
  assert.deepEqual(resolveNodePoses(level.document, world).absent, published.bodies);
  world.step([], {spawns: spawnEntities(published.bodies, 0, {'south.box': {position: [1, 3, 1]}})});
  assert.deepEqual(resolveNodePoses(level.document, world).absent, []);
  world.step([], {despawns: despawnEntities(world, ['north.box'], 1)});
  assert.deepEqual(resolveNodePoses(level.document, world).absent, ['north.box']);
  world.dispose();
}
{
  // The reader a browser runs is the very function Node runs, and the offline import is typed.
  assert.equal(loadInBrowserToo, loadPackedLevel);
  const sign = quad('sign-cm', 1, png(40));
  assert.equal(importGlb(new Uint8Array(sign.bytes)).report.changed, false);
  const converted: {bytes: Uint8Array; report: GlbImportReport} = importGlb(new Uint8Array(sign.bytes), {unit: 'cm', up: 'z'});
  assert.deepEqual([converted.report.format, converted.report.scale, converted.report.roots], [GLB_IMPORT_FORMAT, .01, 1]);
  assert.notEqual(sha256(converted.bytes), sign.sha256);
  assert.throws(() => importGlb(converted.bytes, {unit: 'cm', up: 'z'}), /already imported/);
}
{
  // UI anchors with no DOM: the identity view puts the origin in the middle of the drawing area.
  const anchors: UiAnchor[] = [
    {id: 'go', position: [0, 0, 0], label: 'Start', role: 'button'},
    {id: 'score', position: [.5, .5, 0], label: 'Score: 0', role: 'status'},
    {id: 'gone', position: [3, 0, 0], label: 'Off screen', role: 'button'}];
  const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const projected = projectAnchors(anchors, {viewProjection: identity, rect: {left: 0, top: 0, width: 200, height: 100}});
  assert.deepEqual(projected.map(item => [item.state, item.x, item.y]), [['visible', 100, 50], ['visible', 150, 25], ['outside', null, null]]);
  const ring = createFocusRing();
  ring.update(projected);
  const events: FocusEvent[] = ring.apply({pressed: ['ui.next', 'ui.activate']});
  assert.deepEqual(events, [{type: 'focus', from: null, to: 'go', cause: 'next'}, {type: 'activate', id: 'go'}]);
  assert.deepEqual(ring.pointer({x: 100, y: 50}), [{type: 'activate', id: 'go'}]);
  assert.equal(ring.describe().focusOrder.length, 1);
  assert.throws(() => projectAnchors([{id: 'tiny', position: [0, 0, 0], label: 'Tiny', role: 'button', target: [UI_MIN_TARGET - 1, 44]}],
    {viewProjection: identity, rect: {left: 0, top: 0, width: 200, height: 100}}), RangeError);
  // A box that says whether it is ticked, picked by a screen reader: by name, with no key and no place.
  ring.update(projectAnchors([{id: 'sound', position: [0, 0, 0], label: 'Sound', role: 'checkbox', checked: true}], {viewProjection: identity, rect: {left: 0, top: 0, width: 200, height: 100}}));
  assert.deepEqual(ring.choose('sound', {activate: false}), [{type: 'focus', from: null, to: 'sound', cause: 'direct'}]);
  const description: FocusDescription = ring.describe();
  assert.equal(description.focusOrder[0]?.checked, true);
  // The browser ports are typed for a page, and refuse what is not one.
  const inPage = (stage: HTMLElement, context: AudioContext, bell: AudioNode): string[] => {
    const world: Explorer = createExplorer(stage, {lat: 46.5, lon: 7.9, view: 'orbit'});
    world.navigate({view: 'flight', progress: .5});
    world.navigate({view: 'ground'});
    world.destroy();
    const mirror = createAnchorMirror(stage, {label: 'The board', position: (at, of) => `${at}/${of}`, onChoose: (id, event, cause) => { if (cause === 'pointer') ring.pointer({x: event.clientX, y: event.clientY}); else ring.choose(id); }, onFocus: id => { ring.choose(id, {activate: false}); }});
    const output = createAudioOutput(context, {glide: .05});
    output.attach('bell', bell);
    output.apply(sampleSpatialAudio({position: [0, 0, 0], forward: [0, 0, -1], up: [0, 1, 0]}, [{id: 'bell', position: [1, 0, 0]}]));
    return [...mirror.update(description), ...output.sources];
  };
  assert.equal(typeof inPage, 'function');
  assert.throws(() => createAnchorMirror(undefined as unknown as HTMLElement, {label: 'Nowhere'}), TypeError);
  assert.throws(() => createExplorer(undefined as unknown as HTMLElement), TypeError);
  assert.throws(() => createAudioOutput(undefined as unknown as AudioContext), TypeError);
  // A key struck for less than a tick, told as both when asked to.
  const strike = [{type: 'digital', kind: 'keyboard', device: 'main', control: 'Enter', down: true, epoch: 0}, {type: 'digital', kind: 'keyboard', device: 'main', control: 'Enter', down: false, epoch: 0}] as const;
  const binding = [{kind: 'keyboard', control: 'Enter', action: 'ui.activate'}] as const;
  assert.deepEqual(createInputActionSampler(binding, {pulses: true}).sample(1, strike).pressed, ['ui.activate']);
  assert.deepEqual(createInputActionSampler(binding).sample(1, strike).pressed, []);
}
const rest: Pose = {hip: {rotation: [0, 0, 0, 1], position: [0, 1, 0]}};
assert.deepEqual(blendPoses(rest).hip?.position, [0, 1, 0]);
assert.deepEqual(rootMotionDelta({loop: true, keys: [{tick: 0, position: [0, 0, 0]}, {tick: 10, position: [1, 0, 0]}]}, 0, 5), [.5, 0, 0]);

// An animation graph on ticks: a transition, a state kept as JSON, and a clip carried to a taller rig.
const half = Math.SQRT1_2;
const legRig: Rig = {bones: [{name: 'hip', rest: {position: [0, 1, 0]}}, {name: 'knee', parent: 'hip', rest: {position: [0, -.5, 0]}}]};
const swing: PoseClip = {length: 20, loop: true, keys: [
  {tick: 0, pose: {hip: {rotation: [0, 0, 0, 1]}}}, {tick: 10, pose: {hip: {rotation: [0, 0, half, half]}}}, {tick: 20, pose: {hip: {rotation: [0, 0, 0, 1]}}}]};
const graphDocument: PoseGraphDocument = {format: GRAPH_FORMAT, rig: legRig,
  clips: {still: {length: 1, keys: [{tick: 0, pose: {hip: {rotation: [0, 0, 0, 1]}}}]}, swing},
  parameters: {speed: {default: 0, min: 0, max: 4}},
  states: {still: {clip: 'still'}, swing: {clip: 'swing'}}, initial: 'still',
  transitions: [{from: 'still', to: 'swing', ticks: 4, when: [{parameter: 'speed', above: .5}]}]};
const poseGraph = admitPoseGraph(graphDocument);
let graphState: GraphStateValue = initialGraphState(poseGraph);
for (let tick = 1; tick <= 14; tick++) graphState = advanceGraph(poseGraph, graphState, {speed: 1});
assert.equal(graphState.state, 'swing');
assert.equal(graphState.fade, null);
const swung = poseOf(poseGraph, decodeGraphState(poseGraph, encodeGraphState(poseGraph, graphState)), {speed: 1});
assert.equal(swung.elapsed, 13);
// 13 ticks into the swing the hip has turned back to 63°: the knee hangs half a metre along that direction.
const kneeAt = resolveRigPose(legRig, swung.pose).knee?.position ?? [0, 0, 0];
assert.ok(Math.abs(kneeAt[0] - .5 * Math.sin(.7 * Math.PI / 2)) < 1e-12 && Math.abs(kneeAt[1] - (1 - .5 * Math.cos(.7 * Math.PI / 2))) < 1e-12);
assert.deepEqual(replayGraph(poseGraph, [{tick: 1, parameters: {speed: 1}}], 14), graphState);
const tallRig: Rig = {bones: [{name: 'pelvis', rest: {position: [0, 1.5, 0]}}, {name: 'shin', parent: 'pelvis', rest: {position: [0, -.75, 0]}}]};
assert.equal(retargetClip(swing, {from: legRig, to: tallRig, map: {hip: 'pelvis', knee: 'shin'}}).scale, 1.5);
assert.throws(() => admitPoseGraph({...graphDocument, initial: 'run'}), /graph\.initial: unknown state/);
// Two gaits in phase, a blow from any state that holds the pose it finds, and the clip carried to bones with other axes.
const fight = admitPoseGraph({...graphDocument, clips: {...graphDocument.clips, slow: {...swing, length: 30}}, events: ['hit'], initial: 'gait',
  states: {still: {clip: 'still'}, gait: {blend: {parameter: 'speed', samples: [{at: 0, clip: 'slow'}, {at: 4, clip: 'swing'}], sync: true}}},
  transitions: [{from: '*', to: 'still', ticks: 4, when: [{event: 'hit'}], freeze: true}]});
let struck: GraphStateValue = initialGraphState(fight);
for (let tick = 1; tick <= 6; tick++) struck = advanceGraph(fight, struck, {speed: 2}, tick === 6 ? ['hit'] : []);
assert.equal(struck.fade?.from, undefined);
assert.deepEqual(struck.fade?.frozen?.pose, poseOf(fight, struck, {speed: 2}).pose);
assert.equal(poseOf(fight, struck).transition?.from, null);
const leaning: Rig = {bones: [{name: 'hip', rest: {position: [0, 1, 0], rotation: [0, 0, 1, 0]}}, {name: 'knee', parent: 'hip', rest: {position: [0, .5, 0]}}]};
const carried = retargetMotion(swing, {from: legRig, to: leaning, map: {hip: 'hip', knee: 'knee'}});
// A quarter turn: the knee is half a metre to the side of the hip, on both rigs.
const side = resolveRigPose(leaning, samplePoseClip(leaning, carried.clip, 10).pose).knee?.position ?? [0, 0, 0];
assert.ok(carried.missed.length === 0 && Math.hypot(side[0] - .5, side[1] - 1, side[2]) < 1e-12);
// The Three bridge is typed against the members it reads, so it needs no Three here.
const sampledTrack = {name: 'hip.position', getValueSize: () => 3, createInterpolant: () => ({evaluate: (time: number) => [time, 0, 0]})};
assert.equal(poseClipFromAnimation({duration: .5, tracks: [sampledTrack]}).clip.keys[15]?.pose.hip?.position?.[0], .25);
const bone = {name: 'hip', quaternion: {fromArray(_: readonly number[]) {}, toArray: () => [0, 0, 0, 1]}, position: {fromArray(_: readonly number[]) {}, toArray: () => [0, 1, 0]}};
const skeleton = {name: 'figure', traverse(visit: (node: unknown) => void) { visit(this); visit(bone); }};
assert.deepEqual(bindPose(skeleton, ['hip']).read().hip?.position, [0, 1, 0]);
const film = createThinFilm2D({nx: 8, ny: 2, length: .2, width: .05, slope: .3, viscosity: 1e-4, thickness: 1e-3});
const drained: ThinFilmReceipt = film.advance(.1);
assert.equal(film.checkpoint().format, THIN_FILM_FORMAT);
assert.ok(Math.abs(drained.residual) < 1e-18 && drained.left === 0);
const cells = createCellResidency<{dispose(): void}>({cellSize: 4, loadRadius: 1, keepRadius: 2, maxResident: 16, maxLoading: 2,
  prepare: async () => ({dispose() {}})});
cells.focus([0, 0]);
const noChange: CellChange<{dispose(): void}> | undefined = undefined;
assert.equal(noChange, undefined);
cells.close();
const preview: AssetRevisionPreview = {changes: [], unchanged: [], cost: {triangles: 0, vertices: 0}};
assert.equal(preview.changes.length, 0);

console.log('Published level consumer: source -> pack -> world -> journal -> restore/replay; divergence found at tick 37; refused batch left no trace.');

// Cells published whole: the types of the publisher, with a view that only counts.
const stageView: CellView<{tile: string}> & {on: number} = {on: 0, show() { this.on++; }, swap() {}, hide() { this.on--; }};
const cellPublisher = createCellPublisher({cellSize: 4, loadRadius: 0, maxResident: 1, maxReplacing: 1, bodyOf: () => null,
  prepare: cell => ({visual: {tile: cell.join(',')}, dispose() {}}), view: stageView});
assert.deepEqual(cellPublisher.focus([0, 0]), [0, 0]);
assert.deepEqual(cellPublisher.published(), []);
cellPublisher.close();
