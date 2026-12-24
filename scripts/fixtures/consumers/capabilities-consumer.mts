// What no other consumer imports. Each of these entries is used here for what it is for, from the installed package, and what comes
// out of it is held to what can be worked out by hand.
import {deepEqual, equal, ok, rejects, throws} from 'node:assert/strict';
import {AnimationClip, Group, Object3D, PerspectiveCamera, VectorKeyframeTrack} from 'three';
import {createAssetAnimator} from '@this-rs/3d/asset-animation';
import {createAssetLod} from '@this-rs/3d/asset-lod';
import {createHydrostaticPlate1D} from '@this-rs/3d/hydrostatic-plate';
import {replayTrial, runPairedExperiment} from '@this-rs/3d/lab';
import {MOTION_STEP, engineMotion} from '@this-rs/3d/motion';
import {PhysicsWorld, advanceFrame} from '@this-rs/3d/physics';
import {createReciprocalDrag1D} from '@this-rs/3d/reciprocal-drag';
import {createSceneEffects} from '@this-rs/3d/scene-effects';
import {fillParticles, normalizeParticles} from '@this-rs/3d/scene-effects-sim';
import {buildSceneV2} from '@this-rs/3d/scene-v2';
import {createSceneSimulation} from '@this-rs/3d/simulation';
import {createSpatialWaterExchange1D} from '@this-rs/3d/spatial-water-exchange';
import {createStagedReplacement} from '@this-rs/3d/staged-replacement';
import {createViscousChannel1D} from '@this-rs/3d/viscous-channel';
import type {WorldDocument} from '@this-rs/3d/world';

const near = (value: number, expected: number, within: number, what: string) => ok(Math.abs(value - expected) <= within, `${what}: ${value}, not ${expected}`);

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

// Sparks that are where they are at a time, whatever was drawn before.
{
  const view = buildSceneV2({version: '2', nodes: [{id: 'post', primitive: {kind: 'box', width: 1, height: 1, depth: 1}}]}), camera = new PerspectiveCamera(50, 1, .1, 100); camera.position.set(0, 1, 6);
  const spec = {id: 'sparks', kind: 'particles', rate: 50, lifetime: 1, seed: 9, emitter: 'cone', angle: 30, speed: [1, 2]} as const, effects = createSceneEffects([spec], view.objects, view.scene);
  effects.update(2, camera); ok(effects.object.children.length > 0);
  const sim = normalizeParticles(spec), seen = (time: number) => { const at = new Float32Array(3 * sim.count), count = fillParticles(sim, time, at, new Float32Array(4 * sim.count), new Float32Array(sim.count)); return [count, ...at]; }, first = seen(1.5);
  seen(.2); deepEqual(seen(1.5), first); near(first[0]!, 50, 1, 'how many are alive');
  effects.dispose(); view.dispose();
}

console.log('Capabilities consumer: thirteen entries that no other one uses, each held to a figure worked out by hand.');
