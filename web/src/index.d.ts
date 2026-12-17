export * from './cinematic.js';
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
  terrainTiles?: Array<{key: ActorId; collider: number; cells: number; size: number; origin: Vec3Array}>;
}
/**
 * Reach, in metres from the origin on each axis, of the position of a dynamic
 * rigid body. Positions are f32: further out, slow motion is no longer
 * integrated faithfully (see `docs/world-position-range.md`).
 */
export declare const DYNAMIC_POSITION_LIMIT: 1000;
/** Reach of what integrates no velocity: fixed and kinematic rigid bodies and terrain tiles. */
export declare const STATIC_POSITION_LIMIT: 32768;
/** A square height-field terrain tile for {@link PhysicsWorld.addTerrainTile}. */
export interface TerrainTileCollider {
  /** `(cells + 1) ** 2` heights in metres above `origin[1]`, finite, within ±1e6. */
  heights: Float32Array;
  /** Cells per side, an integer in 1..=256. */
  cells: number;
  /** Side of the tile in metres, 0.001..=1e6. */
  size: number;
  /** Minimum corner `[x, y, z]`; the tile spans `x..x + size` and `z..z + size`. Default `[0, 0, 0]`. */
  origin?: Vec3Array;
  /**
   * `'column-major'` (default): index `i * (cells + 1) + j` for the sample `i`
   * steps along +x and `j` along +z, as `@this-rs/3d/terrain` returns with
   * `heightOrder: 'column-major'`. `'row-major'`: index `j * (cells + 1) + i`.
   */
  heightOrder?: 'column-major' | 'row-major';
  /** 0..=1, default 0.95 (the creation-time floor). */
  friction?: number;
  collisionGroups?: [number, number];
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
  /**
   * Add a static height-field terrain tile under a new ID. Each cell is split
   * from `(i + 1, j)` to `(i, j + 1)`, the split of `@this-rs/3d/terrain`
   * indices. Queries and the character controller see it from the next
   * `refreshQueries()`, `advanceFrame()` or `step()`. Throws on a duplicate ID
   * or an invalid tile, without changing the world.
   */
  addTerrainTile(id: ActorId, tile: TerrainTileCollider): unknown;
  /** Replace the tile of an existing ID; an invalid tile leaves the old one in place. */
  replaceTerrainTile(id: ActorId, tile: TerrainTileCollider): unknown;
  /** Remove a tile and wake what rested on it. Returns false for an unknown ID. */
  removeTerrainTile(id: ActorId): boolean;
  hasTerrainTile(id: ActorId): boolean;
  readonly terrainTileCount: number;
  addActor(id: ActorId, x: number, z: number, radius?: number, elevation?: number): unknown;
  attachActorAtFeet(id: ActorId, x: number, y: number, z: number, radius: number): unknown;
  resizeActor(id: ActorId, radius: number, halfHeight?: number): void;
  addObstacle(id: ActorId, x: number, y: number, z: number, hx: number, hy: number, hz: number): unknown;
  makeBall(id: ActorId, x: number, y: number, z: number, options?: {radius?: number; restitution?: number; kind?: string; density?: number}): unknown;
  getPosition(id: ActorId): Vector;
  footContact(id: ActorId, x: number, z: number, sole?: number): {height: number; relative: number; normal: Vector; body: unknown} | null;
  /**
   * `spec.position` must lie within ±{@link DYNAMIC_POSITION_LIMIT} metres for
   * a dynamic body and within ±{@link STATIC_POSITION_LIMIT} for a fixed or
   * kinematic one.
   */
  addRigidBody(id: ActorId, spec: RigidBodySpec): unknown;
  addSphericalJoint(a: ActorId, b: ActorId, anchorA: Vec3Array, anchorB: Vec3Array): unknown;
  addPrismaticJoint(a: ActorId, b: ActorId, anchorA: Vec3Array, anchorB: Vec3Array, axis: Vec3Array, limits: [number,number]): unknown;
  addRevoluteJoint(a: ActorId, b: ActorId, anchorA: Vec3Array, anchorB: Vec3Array, axisA: Vec3Array, axisB: Vec3Array): unknown;
  getRigidPose(id: ActorId): {position: Vec3Array; rotation: QuaternionArray} | undefined;
  checkpoint(): Checkpoint;
  dispose(): void;
}
export function advanceFrame(world: PhysicsWorld, commands?: readonly Command[]): {tick: number; movements: Movement[]};

export type Vec3Array = [number, number, number];
export type QuaternionArray = [number, number, number, number];
export type PrimitiveRigidShape = {kind: 'sphere'; radius: number}
  | {kind: 'box'; halfExtents: Vec3Array}
  | {kind: 'capsule'; radius: number; halfHeight: number}
  /** Local Y axis, flat ends at ±halfHeight; SI dimensions, 0.001–100 m each. */
  | {kind: 'cylinder'; radius: number; halfHeight: number};
export type CompoundColliderPart = {
  shape: PrimitiveRigidShape;
  /** Translation from the body origin, in metres. */
  position?: Vec3Array;
  /** Local unit quaternion, in x/y/z/w order. */
  rotation?: QuaternionArray;
};
/** Non-nested compound of 1–16 parts attached to one rigid body. */
export type RigidShape = PrimitiveRigidShape | {kind: 'compound'; parts: CompoundColliderPart[]};
/** [membership, filter] unsigned 16-bit masks. Both sides must match for contact. */
export type CollisionGroups = [membership: number, filter: number];
export interface RigidBodySpec {
  position: Vec3Array; shape: RigidShape; rotation?: QuaternionArray; velocity?: Vec3Array;
  fixed?: boolean; kinematic?: boolean; density?: number; friction?: number; restitution?: number;
  /** [membership, filter] unsigned 16-bit masks for physical collision pairs; both directions must match. Defaults to all bits. */
  collisionGroups?: CollisionGroups;
  /** A non-solid fixed primitive. See WorldDocument for journal support. */
  sensor?: true;
}
