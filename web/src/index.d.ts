export type ActorId = string | number;
export interface Vector { x: number; y: number; z: number }
export interface Pose extends Vector { yaw: number }
export interface Frame { steps: number; remainder: number; alpha: number }
export interface MotionEngine {
  backend: 'js' | 'wasm';
  fixedFrame(accumulator: number, elapsed: number): Frame;
  interpolate(previous: Float64Array, current: Float64Array, alpha: number, output: Float64Array, count?: number): Float64Array;
}
export const MOTION_STEP: number;
export const engineMotion: MotionEngine;
export function loadEngineMotion(loader?: () => BufferSource | Response | Promise<BufferSource | Response>): Promise<MotionEngine>;
export class SceneMotion<T extends object = Pose> {
  constructor(options?: {engine?: MotionEngine; pose?: (actor: T) => Pose});
  capture(actors: readonly T[], time: number): void;
  sample(alpha: number): Float64Array;
  renderTime(alpha: number): number;
}
export interface WorldOptions {
  terrain?: {vertices: Float32Array; triangles: Uint32Array};
  groundHeight?: (x: number, z: number) => number;
  radius?: number;
  gravity?: Vector;
  waterAt?: (x: number, z: number) => {surface: number} | null;
  minElevation?: number;
  maxElevation?: number;
}
export interface Command {id: ActorId; dx: number; dy: number; dz: number}
export interface Movement {id: ActorId; dy: number; grounded: boolean; ceilingHit: boolean; blocked: boolean; position: Vector}
export interface Checkpoint {
  format: 'metagochi.physics/2';
  readonly producer: string;
  bytes: Uint8Array;
  tick: number;
  floor: number;
  pets: Array<{key: ActorId; body: number; collider: number; radius: number; height: number}>;
  props: Array<{key: ActorId; body: number; kind: string; radius: number}>;
  constraints: Array<{anchor: number; top: number; bell: number}>;
}
export class PhysicsWorld {
  private constructor();
  static create(options?: WorldOptions): Promise<PhysicsWorld>;
  static restore(checkpoint: Checkpoint, options?: WorldOptions): Promise<PhysicsWorld>;
  /** Validate only the version and producer before reading opaque or encoded bytes. */
  static assertCheckpointProducer(checkpoint: unknown): void;
  readonly tickCount: number;
  /** Make colliders added since the last step visible to the next movement. */
  refreshQueries(): void;
  addActor(id: ActorId, x: number, z: number, radius?: number, elevation?: number): unknown;
  attachActorAtFeet(id: ActorId, x: number, y: number, z: number, radius: number): unknown;
  resizeActor(id: ActorId, radius: number, halfHeight?: number): void;
  addObstacle(id: ActorId, x: number, y: number, z: number, hx: number, hy: number, hz: number): unknown;
  makeBall(id: ActorId, x: number, y: number, z: number, options?: {radius?: number; restitution?: number; kind?: string; density?: number}): unknown;
  getPosition(id: ActorId): Vector;
  footContact(id: ActorId, x: number, z: number, sole?: number): {height: number; relative: number; normal: Vector; body: unknown} | null;
  addRigidBody(id: ActorId, spec: RigidBodySpec): unknown;
  addSphericalJoint(a: ActorId, b: ActorId, anchorA: Vec3Array, anchorB: Vec3Array): unknown;
  addRevoluteJoint(a: ActorId, b: ActorId, anchorA: Vec3Array, anchorB: Vec3Array, axisA: Vec3Array, axisB: Vec3Array, options?: JointOptions): unknown;
  /** Slider along `axis`, local to both bodies, which must start with one orientation. Position 0 at creation. */
  addPrismaticJoint(a: ActorId, b: ActorId, anchorA: Vec3Array, anchorB: Vec3Array, axis: Vec3Array, options?: JointOptions): unknown;
  getRigidPose(id: ActorId): {position: Vec3Array; rotation: QuaternionArray} | undefined;
  checkpoint(): Checkpoint;
  dispose(): void;
}
export function advanceFrame(world: PhysicsWorld, commands?: readonly Command[]): {tick: number; movements: Movement[]};

export type Vec3Array = [number, number, number];
/** Force-based motor: a velocity target with damping, or a position target with stiffness and damping. */
export type JointMotor =
  | {velocity: number; damping: number; maxForce?: number}
  | {position: number; stiffness: number; damping: number; maxForce?: number};
/** Limits and motor targets: radians for a revolute joint, metres for a prismatic one. */
export interface JointOptions {limits?: [min: number, max: number]; motor?: JointMotor; contacts?: boolean}
export type QuaternionArray = [number, number, number, number];
export type PrimitiveRigidShape = {kind: 'sphere'; radius: number}
  | {kind: 'box'; halfExtents: Vec3Array}
  | {kind: 'capsule'; radius: number; halfHeight: number};
export type CompoundColliderPart = {
  shape: PrimitiveRigidShape;
  /** Translation from the body origin, in metres. */
  position?: Vec3Array;
  /** Local unit quaternion, in x/y/z/w order. */
  rotation?: QuaternionArray;
};
/** Non-nested compound of 1–16 parts attached to one rigid body. */
export type RigidShape = PrimitiveRigidShape | {kind: 'compound'; parts: CompoundColliderPart[]};
export interface RigidBodySpec {
  position: Vec3Array; shape: RigidShape; rotation?: QuaternionArray; velocity?: Vec3Array;
  fixed?: boolean; kinematic?: boolean; density?: number; friction?: number; restitution?: number;
  /** Default true. Rapier sleeps a body under 0.4 m/s and 2 rad/s after 0.5 s and a joint motor never wakes it. */
  canSleep?: boolean;
}
