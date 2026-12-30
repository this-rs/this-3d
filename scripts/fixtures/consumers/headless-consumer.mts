import {createInputActionSampler, type InputActionEvent} from '@this-rs/3d/input-actions';
import {createCinematic} from '@this-rs/3d/cinematic';
import {sampleSpatialAudio, type SpatialAudioCue, type SpatialAudioListener} from '@this-rs/3d/spatial-audio';
import {applyDelta, solveAimIk, solveChainIk, solveTwoBoneIk, worldDeltaToLocal,
  type AimIkSolution, type ChainIkSolution, type TwoBoneIkSolution} from '@this-rs/3d/inverse-kinematics';
import assert from 'node:assert/strict';
import {createCoupledWorld, type CoupledDocument} from '@this-rs/3d/coupled-world';
import {createDecisionScheduler} from '@this-rs/3d/decisions';
import {createFluid3D} from '@this-rs/3d/fluid3d';
import {beamResponse, beamSection} from '@this-rs/3d/structures';
import {createOpticsRenderer, type OpticsOptions} from '@this-rs/3d/optics';
import {createGeneration, type Question} from '@this-rs/3d/generation';
import {createTerrainTiles, defaultReliefRecipe, terrainTileTransferList,
  type TerrainTile, type TerrainTileRequest} from '@this-rs/3d/terrain';
import {createGrip} from '@this-rs/3d/grip';
import {bindActorMemory, type PerceptStore} from '@this-rs/3d/embodiment';
import {createCast, type CastDecision, type Incarnation, type Ticket} from '@this-rs/3d/incarnation';
import {createMemoryHost, createMemoryStore, createNarrativeHost, createStory, type StorySource, type TurnContext} from '@this-rs/3d/narrative';
import {createSchool} from '@this-rs/3d/school';
import {createWorld, type BodyWrench, type SensorEvent, type WorldDocument} from '@this-rs/3d/world';
import {createSceneEditor} from '@this-rs/3d/scene-editor';
import {cookLevelPack, loadPackedLevel} from '@this-rs/3d/level-pack';
import {validateSceneV2, type SceneV2} from '@this-rs/3d/scene-schema';
import {samplePrescribedFluid} from '@this-rs/3d/prescribed-fluid';
import {createShallowWater1D} from '@this-rs/3d/shallow-water';
import {createCouplingPort, type CouplingReceipt} from '@this-rs/3d/coupling-port';
import {capillaryUptake, couponFootprint, nodeCellDrag, porousCouponSide, shallowWaterSide, springLatticeSide,
  thinFilmSide} from '@this-rs/3d/coupling-sides';
import {createPorousCoupon, POROUS_FORMAT, type PorousReceipt} from '@this-rs/3d/porous-coupon';
import {filmMaterial, filmSceneNode, filmTransmission, type FilmSceneNode} from '@this-rs/3d/film-scene';
import {createSpringLattice, ropeLattice, type LatticeCheckpoint} from '@this-rs/3d/spring-lattice';
import {createCinematicPlayer, checkCinematic, sampleCinematic, validateCinematic,
  type Cinematic, type CinematicSample} from '@this-rs/3d/cinematic';

assert.throws(() => import.meta.resolve('three'), {code: 'ERR_MODULE_NOT_FOUND'});
const digitalInput = createInputActionSampler([
  {kind: 'keyboard', control: 'Space', action: 'confirm'},
  {kind: 'gamepad', control: 'South', action: 'confirm'},
] as const);
const hit: InputActionEvent = {type: 'digital', kind: 'keyboard', device: 'local',
  control: 'Space', down: true, epoch: 0};
const actionReceipt = digitalInput.sample(1, [hit]);
const held: readonly 'confirm'[] = actionReceipt.held;
assert.deepEqual(held, ['confirm']);
assert.deepEqual(digitalInput.sample(2, [{type: 'focus', focused: false}]).released, ['confirm']);
if (false) {
  // @ts-expect-error Raw digital reports must carry their captured focus epoch.
  digitalInput.sample(3, [{type: 'digital', kind: 'keyboard', device: 'local', control: 'Space', down: true}]);
}

// The caller supplies the WASM kernel. Grid limits apply before the kernel is loaded.
await assert.rejects(createFluid3D(new Uint8Array(), {size:[32,32,33],spacing:1}), /cell budget/);
await assert.rejects(createFluid3D(new Uint8Array(), {size:[4,4,4],spacing:1}), WebAssembly.CompileError);
{
  const beam = {spanM:2,widthM:.1,heightM:.2,densityKgM3:700}, loads = [{positionM:1,forceN:981}];
  const {leftReactionN,rightReactionN} = beamResponse(beam,loads,11e9);
  assert.equal(leftReactionN,rightReactionN);
  assert.ok(Math.abs(leftReactionN-627.84) < 1e-10);
  const mid = beamSection(beam,loads,11e9,1);
  assert.ok(Math.abs(mid.shearLeftN-mid.shearRightN-981) < 1e-10);
}

await assert.rejects(createOpticsRenderer(Uint8Array.of(0,1,2,3)));
// The light of glowing surfaces is asked for by an option of a render, with the most rays that it may cost.
const glow: OpticsOptions = {emissive: {quality: 64, maxSecondaryRays: 1_327_104, area: true}};
assert.equal(glow.emissive?.quality, 64);
const choices: Question = {worth: [2, 1], apart: [[0, 1]], oneOf: [[0, 1]]};
assert.equal(choices.worth[0], 2);
await assert.rejects(createGeneration(Uint8Array.of(0,1,2,3)));
await assert.rejects(createTerrainTiles(Uint8Array.of(0,1,2,3)));
const tileRequest: TerrainTileRequest = {recipe: {...defaultReliefRecipe, seed: 7n, ridge: 0.5},
  x: -3, z: 5, cells: 128, cellSize: 2, lod: 1, heightOrder: 'column-major'};
assert.equal(tileRequest.recipe.octaves, 6);
const transferable = (tile: TerrainTile): ArrayBuffer[] => terrainTileTransferList(tile);
assert.equal(typeof transferable, 'function');
if (false) {
  // @ts-expect-error A tile request names its recipe.
  const incomplete: TerrainTileRequest = {x: 0, z: 0, cells: 64, cellSize: 2};
}
const lens: SceneV2 = {version:'2', materials:[
  {id:'clear', ior:1.55, transmission:1, thickness:1, attenuationColor:[0.5,1,1], attenuationDistance:3}
], nodes:[{id:'lens', material:'clear', primitive:{kind:'sphere'}}]};
assert.equal(validateSceneV2(lens).version,'2');
const editor = createSceneEditor(lens);
assert.equal(editor.apply(0,[{id:'lens',position:[1,0,0]}]),1);
assert.deepEqual(editor.snapshot().nodes,[{id:'lens',material:'clear',primitive:{kind:'sphere'},position:[1,0,0]}]);
assert.equal(editor.undo(1),2);
assert.deepEqual(editor.snapshot(),lens);
assert.equal(editor.redo(2),3);
assert.equal(editor.applyTopology(3,[
  {kind:'addPrimitive',id:'lens-holder',parent:'lens',primitive:{kind:'capsule',radius:.2,halfHeight:.4}},
  {kind:'addPrimitive',id:'sign',primitive:{kind:'quad',width:1,height:.5}},
]),4);
assert.equal(editor.snapshot().nodes.length,3);
assert.equal(editor.applyTopology(4,[{kind:'remove',id:'lens-holder'},{kind:'remove',id:'sign'}]),5);
assert.equal(editor.snapshot().nodes.length,1);
if (false) {
  // @ts-expect-error The same patch cannot specify both rotation representations.
  editor.apply(3,[{id:'lens',rotation:[0,0,0],quaternion:[0,0,0,1]}]);
  // @ts-expect-error A torus is not a SceneV2 visual primitive.
  editor.applyTopology(5,[{kind:'addPrimitive',id:'bad',primitive:{kind:'torus'}}]);
  // @ts-expect-error The capsule contract uses cylindrical halfHeight, not height.
  editor.applyTopology(5,[{kind:'addPrimitive',id:'bad-capsule',primitive:{kind:'capsule',height:1}}]);
}

const scene: SceneV2 = {version: '2', nodes: [
  {id: 'probe', position: [-1,2,.74], primitive: {kind: 'sphere', radius: .25}},
  {id: 'zone', position: [0,2,0], primitive: {kind: 'sphere', radius: .5}},
  {id: 'ball', position: [0,2,0], primitive: {kind: 'sphere', radius: .25}},
]};
const document: WorldDocument = {format: 'this.world/1', scene, simulation: {bodies: [
  {id: 'zone', mode: 'fixed', sensor: true, transit: 'kinematic-sphere', shape: {kind: 'sphere', radius: .5}},
  {id: 'probe', mode: 'kinematic', collisionGroups: [2,1], shape: {kind: 'sphere', radius: .25}},
  {id: 'ball', mode: 'dynamic', density: 600, collisionGroups: [0x8000, 0xffff], shape: {kind: 'sphere', radius: .25}},
], paths: [{id: 'probe', keys: [{tick: 0, position: [-1,2,.74]}, {tick: 1, position: [1,2,.74]}]}]}};
assert.equal(validateSceneV2(scene).version, '2');
const independentInputRun = async (mode: 'off' | 'observe' | 'route') => {
  const running = await createWorld(document);
  const local = createInputActionSampler([{kind: 'keyboard', control: 'Space', action: 'confirm'}]);
  try {
    for (let tick = 1; tick <= 4; tick++) {
      const input = mode === 'off' ? undefined : local.sample(tick, tick === 1 ? [hit] :
        tick === 3 ? [{type: 'focus', focused: false}] : []);
      if (mode === 'route' && input?.pressed.includes('confirm')) {
        running.step([], {wrenches: [{body: 'ball', atTick: running.tick, force: [25,0,0]}]});
      } else {
        running.step();
      }
    }
    return {journal: running.journal(), pose: running.pose('ball'), checkpoint: running.checkpoint()};
  } finally { running.dispose(); }
};
const noInput = await independentInputRun('off');
const observedInput = await independentInputRun('observe');
assert.deepEqual(observedInput, noInput);
const explicitlyRoutedInput = await independentInputRun('route');
assert.notDeepEqual(explicitlyRoutedInput.journal, noInput.journal);
assert.notDeepEqual(explicitlyRoutedInput.pose, noInput.pose);

const packed = await cookLevelPack([{id:'fixture',document}]);
const cooked = await loadPackedLevel(packed,'fixture');
assert.deepEqual(cooked.document,document);
const cookedWorld = await createWorld(cooked.document,{assetCatalog:cooked.assetCatalog});
try {
  assert.deepEqual(cookedWorld.pose('ball')?.position,[0,2,0]);
  assert.equal(cookedWorld.step().tick,1);
} finally { cookedWorld.dispose(); }


// A broken (or replaced with any) declaration must not accept an empty wrench.
if (false) {
  // @ts-expect-error Either a force or a torque must be supplied.
  const empty: BodyWrench = {body: 'ball', atTick: 0};
  void empty;
  const malformed: WorldDocument = {format: 'this.world/1', scene, simulation: {bodies: [
    // @ts-expect-error Both mask positions are required.
    {id: 'ball', mode: 'dynamic', collisionGroups: [1], shape: {kind: 'sphere', radius: .25}},
  ]}};
  void malformed;
  const dynamicSensor: WorldDocument = {format: 'this.world/1', scene, simulation: {bodies: [
    // @ts-expect-error Sensors must be fixed, not dynamic.
    {id: 'zone', mode: 'dynamic', sensor: true, shape: {kind: 'sphere', radius: .5}},
  ]}};
  void dynamicSensor;
  const boxTransit: WorldDocument = {format: 'this.world/1', scene, simulation: {bodies: [
    // @ts-expect-error Transit requires a spherical sensor.
    {id: 'zone', mode: 'fixed', sensor: true, transit: 'kinematic-sphere', shape: {kind: 'box', halfExtents:[.5,.5,.5]}},
  ]}};
  void boxTransit;
}

const world = await createWorld(document);
try {
  const started = world.pose('ball');
  assert.ok(started);
  const state = world.rigidBodyKinematics('ball');
  assert.ok(state);
  assert.ok(state.mass > 30 && state.mass < 40);
  assert.deepEqual(state.centerOfMass, started.position);
  const force: BodyWrench = {body: 'ball', atTick: world.tick, force: [0,1,0]};
  const receipt=world.step([], {wrenches: [force]});
  assert.deepEqual(receipt.wrenches?.[0]?.force, force.force);
  const entry: SensorEvent | undefined=receipt.sensorEvents?.[0];
  assert.deepEqual(entry,{sensor:'zone',body:'ball',kind:'enter'});
  assert.deepEqual(receipt.sensorEvents?.[1],{sensor:'zone',body:'probe',kind:'transit'});
  for (let i=1; i<12; i++) world.step();
  const finished = world.pose('ball');
  assert.ok(finished && finished.position[1] < started.position[1]-.1);
  assert.equal(world.tick,12);
} finally {
  world.dispose();
}

const fluid = samplePrescribedFluid({surfaceY: 0, density: 1000},
  {sphere: {center: [0,0,0], radius: .25}, centerOfMass: [0,0,0]});
assert.ok(Math.abs(fluid.submergedFraction-.5)<1e-12);
assert.ok(fluid.force[1]>300 && fluid.force[1]<325);
const channel = createShallowWater1D({cellWidth: 1, depth: [1,1,1]});
channel.advance(1/60);
assert.deepEqual(channel.state().depth, new Float64Array([1,1,1]));
console.log('Installed strict TypeScript headless consumer: 12 ticks, no Three.js, kinematics, wrench and fluids.');

// Exercise the composition surface without installing Three or an Obrain server.
assert.deepEqual(createSchool()([]),[]);
async function coupled(source: CoupledDocument, wasm: Uint8Array, store: PerceptStore) {
  const simulation = await createCoupledWorld(source,{wasm});
  try {
    const actor = 'pilot';
    const grip = createGrip(simulation,{actor,bodies:['beacon']});
    const memory = bindActorMemory(simulation,{worldId:'tank',sessionId:'a',actorId:actor,store});
    await memory.remember();
    const {wrenches} = grip.sample({observedAt:simulation.tick,body:'beacon',offset:[0,1,0]});
    createDecisionScheduler(simulation).step([],{wrenches});
    const concentration: number | undefined = simulation.sample([0,1,0])?.concentration[0];
    return {snapshot:simulation.checkpoint(),concentration};
  } finally { simulation.dispose(); }
}
assert.equal(typeof coupled,'function');

const opening: Cinematic = {format:'this.cinematic/1', duration:2, skippable:true, tracks:[
  {type:'camera', keys:[{at:0, position:[0,1,5], target:[0,0,0]}, {at:2, cut:true, follow:{node:'lens'}, lookAt:{node:'lens', offset:[0,0,-1]}}]},
  {type:'node', node:'lens', keys:[{at:0, position:[0,0,0]}, {at:2, position:[2,0,0], ease:'easeInOut'}]},
  {type:'events', events:[{at:1, name:'subtitle.show', data:{text:'Hi'}}]},
]};
const admitted: Cinematic = validateCinematic(opening,{scene:lens});
const frame: CinematicSample = sampleCinematic(admitted,1);
assert.deepEqual(frame.nodes,[{node:'lens',position:[1,0,0]}]);
assert.equal(checkCinematic({...opening,duration:0}).errors[0]?.path,'duration');
const heard: string[] = [];
const cutscene = createCinematicPlayer(admitted,{onEvent:(event,{skipped})=>heard.push(event.name+(skipped?'*':'')),
  onEnd:({reason})=>heard.push(reason)});
cutscene.play();
cutscene.advanceTo(0.5);
assert.equal(cutscene.skip(),true);
assert.deepEqual(heard,['subtitle.show*','skipped']);
if (false) {
  // @ts-expect-error A camera key takes a position or a followed node, not both.
  const both: Cinematic = {...opening, tracks:[{type:'camera', keys:[{at:0, position:[0,0,1], follow:{node:'lens'}, target:[0,0,0]}]}]};
  // @ts-expect-error bounce is not a cinematic ease.
  const ease: Cinematic = {...opening, tracks:[{type:'fade', keys:[{at:0, value:1, ease:'bounce'}]}]};
}
// Presentation stays independently consumable without the visual peer.
const timeline = createCinematic({version: 1, duration: 2, shots: [
  {id: 'wide', end: 1, keys: [{at: 0, position: [0,0,4], target: [0,0,0], fov: 50}]},
  {id: 'close', end: 2, keys: [{at: 0, position: [0,0,2], target: [0,0,0], fov: 35}]},
]});
if (timeline.sample(.99).shot !== 'wide' || timeline.sample(1).shot !== 'close') {
  throw new Error('Cinematic consumer did not cut at the authored tick');
}
const ear: SpatialAudioListener = {position:[0,0,0],forward:[0,0,-1],up:[0,1,0]};
const stereo: SpatialAudioCue | undefined = sampleSpatialAudio(ear,[{id:'beep',position:[4,0,0]}])[0];
assert.ok(stereo);
assert.deepEqual([stereo.left,stereo.right],[0,.25]);
const absent = sampleSpatialAudio(ear,[{id:'beep',position:[4,0,0]}],{outputAvailable:false})[0];
assert.deepEqual(absent && [absent.status,absent.left,absent.right],['unavailable',0,0]);

const plantedLeg: TwoBoneIkSolution = solveTwoBoneIk({root:[0,1,0], mid:[.1,.5,0], tip:[0,0,0],
  target:[.2,.1,0], pole:[1,0,0], weight:.5, maxBend:2.6});
assert.equal(plantedLeg.reached, true);
const thighLocal: [number, number, number, number] = worldDeltaToLocal([0,0,0,1], [0,0,0,1], plantedLeg.rootRotation);
const shinLocal = worldDeltaToLocal(applyDelta(plantedLeg.rootRotation, [0,0,0,1]), [0,0,0,1], plantedLeg.midRotation);
assert.equal(shinLocal.length, 4);
assert.equal(thighLocal.length, 4);
const gaze: AimIkSolution = solveAimIk({position:[0,1.6,0], rotation:[0,0,0,1], target:[1,1.6,1], worldUp:[0,1,0]});
assert.equal(gaze.aimed, true);
const tail: ChainIkSolution = solveChainIk({joints:[[0,0,0],[0,1,0],[0,2,0]], target:[1,1,0]});
assert.equal(tail.joints.length, 3);
// @ts-expect-error a two-bone chain needs its target.
assert.throws(() => solveTwoBoneIk({root:[0,1,0], mid:[0,.5,0], tip:[0,0,0]}), RangeError);

// A tethered rope in a stream, through the coupling port: one window, then a stale tick refused.
const tether = ropeLattice({dt: 1/240, segments: 4, from: [1.125, 0, 0], spacing: .25, mass: 2, stiffness: 2000,
  damping: 20, breakStrain: .05, pinned: [0]});
const ropeSide = springLatticeSide(tether, {id: 'rope'});
const reach = shallowWaterSide({cellWidth: .25, depth: Array(16).fill(1), discharge: Array(16).fill(.5)}, {period: 1/240});
const coupling = createCouplingPort({dt: 1/240, quantity: {name: 'streamwise momentum', unit: 'kg·m/s'},
  sides: [ropeSide, reach], law: nodeCellDrag({coefficient: 20, scheme: 'relaxed'})});
const firstWindow: CouplingReceipt = coupling.advance(0);
assert.equal(firstWindow.tick, 1);
assert.ok(firstWindow.transferred < 0, 'the water gave momentum to the rope');
assert.deepEqual(coupling.manifest.sides.map(side => side.id), ['rope', 'water']);
assert.throws(() => coupling.advance(0), /stale tick/);
assert.throws(() => createCouplingPort({dt: 1/240,
  // @ts-expect-error the exchanged unit is one of the port's units.
  quantity: {name: 'force', unit: 'N'}, sides: [ropeSide, reach], law: nodeCellDrag({coefficient: 1})}), RangeError);
const savedRope: LatticeCheckpoint = createSpringLattice(tether).checkpoint();
assert.equal(savedRope.format, 'this.spring-lattice/1');

// A wet tilted tray and a porous coupon on it, through the same port: the coupon drinks what the film gives.
const trayGrid = {nx: 12, ny: 6, dx: .6 / 12, dy: .3 / 6};
const patch = couponFootprint(trayGrid, {x: [.25, .35], y: [.1, .2]});
const filmSide = thinFilmSide({nx: 12, ny: 6, length: .6, width: .3, slope: .17, viscosity: 1e-4, thickness: 1e-3,
  outlet: {from: .1, to: .2}}, {period: .1});
const couponSpec = {format: POROUS_FORMAT, areas: patch.areas, thickness: 2e-3, porosity: .5, permeability: 1e-12,
  viscosity: .12, closure: {kind: 'front' as const, suction: 3000}};
const tray = createCouplingPort({dt: .1, quantity: {name: 'liquid volume', unit: 'm³'},
  sides: [filmSide, porousCouponSide(couponSpec, {period: .1, cells: patch.cells})], law: capillaryUptake()});
for (let window = 0; window < 20; window++) tray.advance(window);
assert.ok(tray.report().transferred > 1e-6, 'the coupon drank from the film');
assert.deepEqual(tray.manifest.law.reads, ['m', 'm³']);
const soaked: PorousReceipt = createPorousCoupon(couponSpec).advance(1, createPorousCoupon(couponSpec).demand(1));
assert.ok(soaked.absorbed > 0 && soaked.residual === 0);
// @ts-expect-error a closure is one of the three kinds.
assert.throws(() => createPorousCoupon({...couponSpec, closure: {kind: 'richards'}}), RangeError);

// The film of that tray as a renderer receives it, and the optics of a film that thick, with no renderer here.
const wetFilm = {nx: trayGrid.nx, ny: trayGrid.ny, dx: trayGrid.dx, dy: trayGrid.dy,
  thickness: (tray.side('film') as {thickness: number[]}).thickness};
const drawn: FilmSceneNode | null = filmSceneNode(wetFilm, {slope: .17, material: 'liquid'});
assert.ok(drawn && drawn.quads > 0 && drawn.node.mesh.indices.length % 3 === 0);
validateSceneV2({version: '2', materials: [filmMaterial({id: 'liquid', attenuationColor: [.25, .55, .9], attenuationDistance: 2e-3})],
  nodes: [drawn.node]} as SceneV2);
const seenThrough = filmTransmission({thickness: 1e-3, cosIncidence: .8, ior: 1.333});
assert.ok(Math.abs(seenThrough.transmitted[0]! + seenThrough.reflected[0]! - 1) < 1e-12, 'a clear film loses nothing');
// @ts-expect-error the incidence is a cosine, not an angle in a string.
assert.throws(() => filmTransmission({thickness: 1e-3, cosIncidence: '50deg'}), RangeError);

// A character is a host identity with a body; its turns are plain data, and what it remembers is its own.
const npcDoc: WorldDocument = {format: 'this.world/1', scene: {version: '2', nodes: [
  {id: 'first', position: [-2, 0, 0], primitive: {kind: 'sphere', radius: .3}},
  {id: 'second', position: [-2, 0, 2], primitive: {kind: 'sphere', radius: .3}},
  {id: 'spare', position: [-4, 0, 0], primitive: {kind: 'sphere', radius: .3}}]},
  simulation: {actors: [{id: 'first', speed: 2}, {id: 'second', speed: 2}, {id: 'spare', speed: 2}]}};
const npcWorld = await createWorld(npcDoc);
const npcCast = createCast(npcWorld, {worldId: 'stage', branch: 'main'});
const npcAda: Incarnation = npcCast.bind({character: 'ada', body: {actor: 'first'}, capabilities: ['move', 'speak']});
npcCast.bind({character: 'bo', body: {actor: 'second'}, capabilities: ['move', 'speak']});
assert.deepEqual([npcAda.incarnation, npcAda.body], [1, {kind: 'actor', id: 'first', generation: 0}]);
const npcStory: StorySource = {format: 'this.story/1', id: 'stage', revision: 1,
  chapters: [{id: 'one', facts: [{id: 'door', text: 'The stage door is to the east.'}]}],
  characters: [{id: 'ada', profile: {version: 1, name: 'Ada'}, knows: ['door']}, {id: 'bo', profile: {version: 1, name: 'Bo'}}]};
const npcMemory = createMemoryHost({world: 'stage', campaign: 'npcTurn', branch: 'main', store: createMemoryStore(), characters: ['ada', 'bo']});
const npcHost = createNarrativeHost({cast: npcCast, story: createStory(npcStory), memory: npcMemory});
const npcTurn: TurnContext = await npcHost.turn('ada');
assert.deepEqual([npcTurn.brief.canon.map(fact => fact.id), npcTurn.memory.status, npcTurn.heard], [['door'], 'bound', []]);
// The ticket crosses a wire and comes back; the world went on meanwhile.
const npcTicket: Ticket = JSON.parse(JSON.stringify(npcTurn.ticket));
for (let tick = 0; tick < 10; tick++) npcHost.step();
const npcSpoken: CastDecision = npcHost.decide(npcTicket, {intent: {say: {to: 'bo', text: 'Places, please.'}},
  notes: [{class: 'memory', text: 'I called places.', source: npcTurn.memory.attested[0]!.id}]});
assert.deepEqual([npcSpoken.status, npcSpoken.kind, npcSpoken.observedAt, npcSpoken.validatedAt], ['queued', 'say', 0, 10]);
assert.deepEqual(npcHost.step().events.map(event => [event.from.character, event.to.character, event.text]), [['ada', 'bo', 'Places, please.']]);
await npcHost.flush();
assert.deepEqual((await npcHost.turn('bo')).memory.dialogue.map(row => [row.kind, row.data.text]), [['heard', 'Places, please.']]);
assert.deepEqual((await npcMemory.open('ada').recall({through: npcWorld.tick})).memory.map(row => row.data.text), ['I called places.']);
// Another body under the same identity: the old ticket is void, the memory stays hers.
const npcStale = npcCast.begin('ada').ticket;
assert.equal(npcCast.rebind('ada', {actor: 'spare'}).incarnation, 2);
assert.equal(npcCast.submit(npcStale, {move: [1, 0]}).reason, 'stale-incarnation');
const npcSecond: TurnContext = await npcHost.turn('ada');
assert.deepEqual([npcSecond.ticket.body.id, npcSecond.memory.memory.length, npcSecond.memory.dialogue.map(row => row.kind)], ['spare', 1, ['said']]);
// @ts-expect-error a note is the controller's own memory or hypothesis, never an attested fact.
assert.equal(npcHost.decide(npcSecond.ticket, {intent: {}, notes: [{class: 'attested', text: 'It is so.'}]}).reason, 'invalid-intent');
assert.throws(() => npcMemory.open('carol'), /no memory space was provisioned for carol/);
npcWorld.dispose();
