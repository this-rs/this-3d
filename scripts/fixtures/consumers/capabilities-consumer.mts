// What no other consumer imports. Each of these entries is used here for what it is for, from the installed package, and what comes
// out of it is held to what can be worked out by hand.
import {deepEqual, equal, ok, rejects, throws} from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {AnimationClip, Group, Object3D, PerspectiveCamera, VectorKeyframeTrack} from 'three';
import {createAssetAnimator} from '@this-rs/3d/asset-animation';
import {createAssetLod} from '@this-rs/3d/asset-lod';
import {assetLevels, createAssetCatalog, placeAsset, type AssetMetadata, type AssetRecord, type PlacedAsset} from '@this-rs/3d/assets';
import {createCatchment} from '@this-rs/3d/catchment';
import {hailJourney} from '@this-rs/3d/hail';
import {hydrometeor} from '@this-rs/3d/hydrometeors';
import {hailImpact} from '@this-rs/3d/material-impact';
import {combustion} from '@this-rs/3d/combustion';
import {hailImpact, surfaceMaterials} from '@this-rs/3d/material-impact';
import {hailJourney} from '@this-rs/3d/hail';
import {createCatchment} from '@this-rs/3d/catchment';
import {advanceSurface, hydrometeor} from '@this-rs/3d/hydrometeors';
import {createFireView} from '@this-rs/3d/fire';
import {createHydrostaticPlate1D} from '@this-rs/3d/hydrostatic-plate';
import {replayTrial, runPairedExperiment} from '@this-rs/3d/lab';
import {MOTION_STEP, engineMotion} from '@this-rs/3d/motion';
import {PhysicsWorld, advanceFrame} from '@this-rs/3d/physics';
import {createPlanetGeology, solvePlanetDrainage} from '@this-rs/3d/planet-geology';
import {createReciprocalDrag1D} from '@this-rs/3d/reciprocal-drag';
import {createSceneEffects} from '@this-rs/3d/scene-effects';
import {fillParticles, normalizeParticles} from '@this-rs/3d/scene-effects-sim';
import {buildSceneV2} from '@this-rs/3d/scene-v2';
import {createSceneSimulation} from '@this-rs/3d/simulation';
import {createSpatialWaterExchange1D} from '@this-rs/3d/spatial-water-exchange';
import {createStagedReplacement} from '@this-rs/3d/staged-replacement';
import {createSwell, cruise, wakeHeight} from '@this-rs/3d/swell';
import {createViscousChannel1D} from '@this-rs/3d/viscous-channel';
import {createWorld, type WorldDocument} from '@this-rs/3d/world';

const near = (value: number, expected: number, within: number, what: string) => ok(Math.abs(value - expected) <= within, `${what}: ${value}, not ${expected}`);

// Normal kinetic energy, an actual bounded hail journey, a calm flat catchment,
// and the latent heat of fusion. Each comes from its own public package entry.
{
  const body = {diameter: .02, speed: 10, density: 800, roughness: .5, ice: .003, water: .001};
  const hit = hailImpact(body, 'rock');
  near(hit.energy, .2, 1e-12, 'normal impact energy');
  near(hit.coreMass + hit.fragmentMass, body.ice, 1e-12, 'ice mass');
  near(hit.reboundEnergy + hit.fractureEnergy + hit.fragmentEnergy + hit.dissipatedEnergy, .2, 1e-12, 'impact balance');
  ok(surfaceMaterials.rock.modulus > surfaceMaterials.soil.modulus);
  const journey = hailJourney({base: 5000, top: 9500, freezing: 1030, updraft: 29, supercooled: 1}, true);
  ok(journey.formed && journey.release && journey.ground && journey.history.length > 0);
  const first = journey.history[0]!, last = journey.ground;
  near(first.ice + last.caught, last.ice + last.water + last.shed, 1e-12, 'hail water balance');
  const grid = createCatchment({nx: 3, nz: 1, dx: 1, bed: [.125, 0, .0625], depth: [0, .125, .0625]});
  grid.advance(60);
  deepEqual([...grid.depth], [0, .125, .0625]);
  near(grid.ledger().residual, 0, 1e-12, 'catchment water balance');
  near(hydrometeor('rain', .004).mass, Math.PI / 6 * .004 ** 3 * 1000, 1e-12, 'drop mass');
  near(advanceSurface({ice: .4}, {netRadiation: 334, temperature: 0}, 100).melted, .1, 1e-12, 'surface fusion heat');
}

// The same meridian bounds both sides of the map. A 5 m drop across a 10 m
// cell entrains 1% of the drop over 100 square metres at half hardness.
{
  const world = createPlanetGeology({seed: 24});
  deepEqual(world.sample(30, 180), world.sample(30, -180));
  const coast = world.solve({lat: 30, lon: -134, size: 3, steps: 0});
  equal(coast.initial[4], world.sample(30, -134).elevation);
  const grid = solvePlanetDrainage({size: 3, spacing: 10, steps: 1, elevation: [8, 8, 2, 8, 8, 3, 8, 8, 8]});
  equal(grid.receiver[4], 5);
  near(grid.budget.exported, 5, 1e-12, 'sediment volume');
}

// Check the public units of both precipitation models.
{
  const {ground} = hailJourney({base: 5000, top: 9500, freezing: 1030, updraft: 29, supercooled: 1});
  ok(ground);
  near(hailImpact(ground, 'rock').energy, .5 * (ground.ice + ground.water) * ground.speed ** 2, 1e-12, 'normal energy');
  near(hydrometeor('rain', .004).mass, 1000 * Math.PI / 6 * .004 ** 3, 1e-12, 'drop mass');
  const cell = createCatchment({nx: 1, nz: 1, dx: 2, bed: 3});
  cell.advance(10, {rain: 36, temperature: 7});
  near(cell.ledger().input, .0004, 1e-12, 'rain volume');
  near(cell.ledger().residual, 0, 1e-12, 'water balance');
}

// Burn one mole of methane in dry air and use the heat in the Three.js view.
{
  const {co2Kg, waterKg, netJ} = combustion({fuel: 'methane', massKg: 0.016043});
  near(co2Kg, .044009, 1e-12, 'carbon dioxide');
  near(waterKg, .03603, 1e-12, 'water vapour');
  const view = createFireView();
  ok(view.update({fuel: 'methane', time: 0, powerW: netJ / 60}) > 0);
  view.dispose();
}

// A boat comes to rest after 32 metres. Without wind the sea is flat away from it.
{
  const log = [{time: 0, speed: 8}, {time: 4, speed: 0}];
  const {distance, speed} = cruise(5, 0, log);
  equal(distance, 32);
  equal(speed, 0);
  equal(wakeHeight(1, 0, speed), 0);
  deepEqual(createSwell({wind: 0}).sample(3, 5, 120).position, [3, 0, 5]);
}

// The clock: whole ticks of a sixtieth, what is left of them, and five at the most in a frame.
{
  const {steps, alpha} = engineMotion.fixedFrame(0, 2.5 * MOTION_STEP);
  equal(steps, 2); near(alpha, .5, 1e-9, 'half a tick is left');
  equal(engineMotion.fixedFrame(0, 4).steps, 5);
}

// A scene that falls, by its nodes; and the same fall, by the physics alone.
const fallen = 9.81 * .5 ** 2 / 2;
{
  const view = buildSceneV2({version: '2', nodes: [{id: 'ball', position: [0, 6, 0], primitive: {kind: 'sphere', radius: .5}}]});
  const simulation = await createSceneSimulation(view, [{id: 'ball', shape: {kind: 'sphere', radius: .5}}]);
  for (let k = 0; k < 30; k++) simulation.step();
  simulation.sample(1);
  near(view.objects.get('ball')!.position.y, 6 - fallen, .015, 'where a node is after half a second');
  simulation.dispose(); view.dispose();
  const world = await PhysicsWorld.create();
  world.addRigidBody('ball', {position: [0, 6, 0], shape: {kind: 'sphere', radius: .5}});
  for (let k = 0; k < 30; k++) advanceFrame(world);
  near(world.getRigidPose('ball')!.position[1], 6 - fallen, .015, 'where a body is after half a second');
  world.dispose();
}

// A paired experiment: the same seed, one that sees where it goes and one that does not; and the record of it, played again.
{
  const source: WorldDocument = {format: 'this.world/1', scene: {version: '2', nodes: [{id: 'pilot', position: [0, .6, 0], primitive: {kind: 'capsule', radius: .3, halfHeight: .25}},
    {id: 'goal', position: [4, .5, 0], primitive: {kind: 'sphere', radius: .4}}]}, simulation: {bodies: [{id: 'goal', mode: 'fixed', shape: {kind: 'sphere', radius: .4}}], actors: [{id: 'pilot', radius: .3, halfHeight: .25, speed: 2, sight: 10}]}};
  const {pairs} = await runPairedExperiment({source, actor: 'pilot', ticks: 30, seeds: [1, 2],
    policy: () => ({visible}) => visible.some(({id}) => id === 'goal') ? [1, 0] : [0, 0], treatment: seen => ({...seen, visible: []}), measure: ({self}) => ({way: self.position[0]})}, {capture: true});
  for (const {baseline, variant, deltas} of pairs) {
    near(baseline.metrics.way!, 1, 1e-3, 'the one that sees goes a metre'); equal(variant.metrics.way, 0); near(deltas.way!, -1, 1e-3, 'what sight is worth');
    deepEqual(await replayTrial(source, baseline), {matched: true, tick: 30});
  }
}

// Three small solvers: a parabola between two plates, two masses that drag each other, a body that rows, a plate that bears a lake.
{
  const channel = createViscousChannel1D({gap: 1, kinematicViscosity: 1, acceleration: 1, intervals: 16});
  for (let k = 0; k < 40; k++) channel.advance(.05);
  near(channel.state().velocity[8]!, .125, 1e-6, 'the middle of the parabola');
  const pair = await createReciprocalDrag1D({bodyMass: 2, fluidMass: 8, dragCoefficient: 4, initialFluidVelocity: 1});
  for (let tick = 0; tick < 120; tick++) pair.step(tick);
  const {bodyMass, bodyVelocity, fluidMomentum} = pair.state();
  near(bodyMass * bodyVelocity + fluidMomentum, 8, 1e-4, 'the momentum of the two'); near(bodyVelocity, .8, .01, 'the speed they come to');
  pair.dispose();
  const rower = await createSpatialWaterExchange1D({cellWidth: 1, density: 1000, bodyMass: 100, depth: new Array<number>(8).fill(1)});
  const {waterImpulse, measuredBodyImpulse} = await rower.step(0, 20);
  equal(waterImpulse, 20); near(measuredBodyImpulse, -20, 1e-3, 'what the water is given, the body loses');
  await rejects(rower.step(0, 20)); rower.dispose();
  // A square metre of bed under a metre of water, borne by what weighs as much: it stays.
  const plate = createHydrostaticPlate1D({cellWidth: 1, density: 1000, depth: new Array<number>(6).fill(1), plate: {cell: 3, mass: 50, preload: (1000 + 50) * 9.81, stiffness: 1e4, damping: 100}});
  for (let tick = 0; tick < 60; tick++) plate.step(tick);
  near(plate.state().displacement, 0, 1e-9, 'a plate that is borne as it is loaded'); plate.dispose();
}

// A generation made aside: published whole, or released.
{
  const log: string[] = [], made = (name: string) => ({name, tick: () => 0, dispose: () => { log.push(name); }}), stage = createStagedReplacement(made('first'), (name: string) => made(name));
  await stage.stage('second'); ok(stage.rollback()); deepEqual(log, ['second']);
  await stage.stage('third'); const retired = stage.commit(); equal(stage.active()?.name, 'third'); equal(retired.name, 'first'); deepEqual(log, ['second']);
  stage.close(); deepEqual(log, ['second', 'third']);
}

// A clip that is approved, by ticks; and the finer or coarser of two, by distance.
{
  const root = new Group(), arm = new Object3D(); arm.name = 'arm'; root.add(arm);
  const clip = new AnimationClip('raise', 1, [new VectorKeyframeTrack('arm.position', [0, 1], [0, 0, 0, 0, 2, 0])]), animator = createAssetAnimator(root, [clip], {approvedNames: ['raise'], ticksPerSecond: 60});
  throws(() => animator.play('lower', {atTick: 0}));
  animator.play('raise', {atTick: 10, loop: false}); animator.sample(25);
  near(arm.position.y, .5, 1e-6, 'a quarter of a second into it'); animator.stop();
  const visual = new Group(), fine = new Object3D(), coarse = new Object3D(); visual.add(fine, coarse);
  const lod = createAssetLod(visual, [{id: 'fine', node: fine, from: 0}, {id: 'coarse', node: coarse, from: 10}], {hysteresis: 1});
  deepEqual([5, 10.5, 11.5, 9.5, 8.5].map(distance => lod.sample(distance).id), ['fine', 'fine', 'coarse', 'coarse', 'fine']);
  equal(fine.visible && !coarse.visible, true); lod.dispose();
}

// A model by its ID: how large it is, what touches the others in its place, and what stands for it from ten metres on.
{
  // `sheets` squares of two triangles, a tenth of a metre apart, one metre by two.
  const model = (sheets: number): Uint8Array => {
    const points = Float32Array.from(Array.from({length: sheets}, (_, k) => [-.5, 0, .1 * k, .5, 0, .1 * k, .5, 2, .1 * k, -.5, 0, .1 * k, .5, 2, .1 * k, -.5, 2, .1 * k]).flat()), bin = Buffer.from(points.buffer);
    const raw = Buffer.from(JSON.stringify({asset: {version: '2.0'}, scene: 0, scenes: [{nodes: [0]}], nodes: [{mesh: 0, translation: [0, 1, 0]}], meshes: [{primitives: [{attributes: {POSITION: 0}}]}], buffers: [{byteLength: bin.length}],
      bufferViews: [{buffer: 0, byteLength: bin.length}], accessors: [{bufferView: 0, componentType: 5126, type: 'VEC3', count: points.length / 3}]})), json = Buffer.concat([raw, Buffer.alloc((4 - raw.length % 4) % 4, 0x20)]);
    const words = (...list: number[]) => Buffer.from(Uint32Array.from(list).buffer);
    return Buffer.concat([words(0x46546c67, 2, 28 + json.length + bin.length, json.length, 0x4e4f534a), json, words(bin.length, 0x004e4942), bin]);
  };
  const record = (id: string, bytes: Uint8Array): AssetRecord => ({id, bytes, sha256: createHash('sha256').update(bytes).digest('hex'), license: 'CC0-1.0', provenance: 'drawn by this consumer'});
  const catalog = await createAssetCatalog([{...record('door', model(3)), collider: {kind: 'compound', parts: [{shape: {kind: 'box', halfExtents: [.5, 1, .1]}, position: [0, 2, .1]}]}, lod: {levels: [{asset: 'door.far', from: 10}]}}, record('door.far', model(1))]);
  const card: AssetMetadata = catalog.metadata('door')!; deepEqual([card.bounds.min, card.bounds.max.map(Math.fround)], [[-.5, 1, 0], [.5, 3, .2].map(Math.fround)]);
  deepEqual(assetLevels(catalog, 'door').levels.map(({asset, from, triangles}) => [asset, from, triangles]), [['door', 0, 6], ['door.far', 10, 2]]);
  const {node, body}: PlacedAsset = placeAsset(catalog, {id: 'way-out', asset: 'door', position: [4, 0, 0], mode: 'fixed'});
  // @ts-expect-error What stands still has no speed.
  throws(() => placeAsset(catalog, {id: 'way-out', asset: 'door', mode: 'fixed', velocity: [1, 0, 0]}));
  const document: WorldDocument = {format: 'this.world/1', scene: {version: '2', nodes: [node]}, simulation: {bodies: [body]}}, world = await createWorld(document, {assetCatalog: catalog});
  near(world.raycast({origin: [4, 2, 5], direction: [0, 0, -1], maxDistance: 10})!.distance, 4.8, 1e-5, 'how far the door is'); world.dispose();
}

// Sparks that are where they are at a time, whatever was drawn before.
{
  const view = buildSceneV2({version: '2', nodes: [{id: 'post', primitive: {kind: 'box', width: 1, height: 1, depth: 1}}]}), camera = new PerspectiveCamera(50, 1, .1, 100); camera.position.set(0, 1, 6);
  const spec = {id: 'sparks', kind: 'particles', rate: 50, lifetime: 1, seed: 9, emitter: 'cone', angle: 30, speed: [1, 2]} as const, effects = createSceneEffects([spec], view.objects, view.scene);
  effects.update(2, camera); ok(effects.object.children.length > 0);
  const sim = normalizeParticles(spec), seen = (time: number) => { const at = new Float32Array(3 * sim.count), count = fillParticles(sim, time, at, new Float32Array(4 * sim.count), new Float32Array(sim.count)); return [count, ...at]; }, first = seen(1.5);
  seen(.2); deepEqual(seen(1.5), first); near(first[0]!, 50, 1, 'how many are alive');
  effects.dispose(); view.dispose();
}

console.log('Capabilities consumer: what no other one uses, each held to a figure worked out by hand.');
