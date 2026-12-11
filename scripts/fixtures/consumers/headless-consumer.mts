import assert from 'node:assert/strict';
import {createWorld, type BodyWrench, type SensorEvent, type WorldDocument} from '@this-rs/3d/world';
import {validateSceneV2, type SceneV2} from '@this-rs/3d/scene-schema';
import {samplePrescribedFluid} from '@this-rs/3d/prescribed-fluid';
import {createShallowWater1D} from '@this-rs/3d/shallow-water';

assert.throws(() => import.meta.resolve('three'), {code: 'ERR_MODULE_NOT_FOUND'});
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
