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
  /** The frame of the simulation is now this many metres further: what was captured is told from there, so that nothing jumps. */
  shift(by: Readonly<Vec3Array>): void;
}
export interface WorldOptions {
  terrain?: {vertices: Float32Array; triangles: Uint32Array};
  groundHeight?: (x: number, z: number) => number;
  radius?: number;
  gravity?: Vector;
  waterAt?: (x: number, z: number) => {surface: number} | null;
  minElevation?: number;
  maxElevation?: number;
  /** A body that moves leaves below this height, −1e6..0 m (default −4). */
  belowWorld?: number;
}
export interface Command {id: ActorId; dx: number; dy: number; dz: number}
/**
 * Where a tick takes an actor. `position` is the centre of its capsule: a
 * standing actor has its sole 20 mm above its support. `blocked`: something
 * held it to less than 70 % of its walk; what a slope takes does not count.
 * See docs/actor-locomotion.md.
 */
export interface Movement {id: ActorId; dy: number; grounded: boolean; ceilingHit: boolean; blocked: boolean; position: Vector}
export interface Checkpoint {
  format: 'metagochi.physics/2';
  readonly producer: string;
  /** Absent only in historical physics/2 checkpoints. */
  readonly stateCodec?: string;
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
/**
 * Greatest speed, in m/s, of a velocity handed to {@link PhysicsWorld}. Rapier
 * caps the speed of a body at this norm when it integrates a step, so a faster
 * request is refused instead of moving slower than asked. A velocity written
 * straight to a Rapier body is not checked: beyond this norm it is capped by
 * the backend at the next step, without a message.
 */
export declare const LINEAR_VELOCITY_LIMIT: 400;
/** Contact events kept between two {@link PhysicsWorld.drainContactEvents}; further ones are counted in `dropped`. */
export declare const CONTACT_EVENT_LIMIT: 1024;
/**
 * What a contact event names a collider by: the host ID it was created under.
 * `part` is the index of the collider in its body (0 for a primitive shape,
 * the part order for a compound). `floor` is the creation-time floor; `other`
 * is a collider created without a kept ID (`addObstacle`).
 */
export type ContactRef =
  | {kind: 'body'; id: ActorId; part: number}
  | {kind: 'actor'; id: ActorId}
  | {kind: 'terrain'; id: ActorId}
  | {kind: 'floor'}
  | {kind: 'other'};
/**
 * Two colliders started (`begin`) or stopped (`end`) touching during the step
 * that brought the world to `tick`. `a` is the collider created first.
 * For a solid `begin`: `point` is the deepest world contact point, `normal`
 * the unit world normal from `a` towards `b`, `impulse` the magnitude of the
 * contact force of that step times the step, in N·s (0 when the solver
 * applied none yet). `point`, `normal` and `impulse` are null for an `end` and
 * for a sensor pair (`sensor: true`).
 */
export interface ContactEvent {
  tick: number; kind: 'begin' | 'end'; a: ContactRef; b: ContactRef; sensor: boolean;
  point: Vec3Array | null; normal: Vec3Array | null; impulse: number | null;
}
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
  /**
   * `heights` go on for so many more cells on every side, `(cells + 1 + 2 * apron) ** 2` of them, 0..=8 (default 0):
   * the first of the neighbouring tiles, by which what crosses the border finds one ground.
   */
  apron?: number;
  /** 0..=1, default 0.95 (the creation-time floor). */
  friction?: number;
  collisionGroups?: [number, number];
}
export class PhysicsWorld {
  private constructor();
  static create(options?: WorldOptions): Promise<PhysicsWorld>;
  static restore(checkpoint: Checkpoint, options?: WorldOptions, migration?: {checkpointMigration?: CheckpointMigrationMode}): Promise<PhysicsWorld>;
  /** Validate only the version and producer before reading opaque or encoded bytes. */
  static assertCheckpointProducer(checkpoint: unknown): void;
  readonly tickCount: number;
  /** Where the frame stands in that of the host, in whole metres. */
  readonly origin: Readonly<Vec3Array>;
  /**
   * Move the frame: every body goes by the difference and nothing else changes, asleep what was asleep. `placeOf(id)`
   * tells where a body stands in the host's own frame, for those that the host knows better than single precision
   * does. Returns whether the frame did move. Before any kinematic target for the coming step.
   */
  rebase(origin: Vec3Array, placeOf?: (id: ActorId) => Vec3Array | undefined): boolean;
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
   * kinematic one, and `spec.velocity` within a speed of
   * {@link LINEAR_VELOCITY_LIMIT} m/s (RangeError beyond, nothing is clamped).
   *
   * A dynamic body that travels more than a quarter of its thinnest dimension
   * in a step is swept along its velocity against fixed, kinematic and dynamic
   * bodies, up to the speed limit. Not swept: a fast kinematic body, a fast
   * rotation, and a velocity written straight to the returned Rapier body
   * while it sleeps (use {@link PhysicsWorld.setRigidVelocity}).
   */
  addRigidBody(id: ActorId, spec: RigidBodySpec | FixedConvexBodySpec): unknown;
  addSphericalJoint(a: ActorId, b: ActorId, anchorA: Vec3Array, anchorB: Vec3Array): unknown;
  addPrismaticJoint(a: ActorId, b: ActorId, anchorA: Vec3Array, anchorB: Vec3Array, axis: Vec3Array, limits: [number,number]): unknown;
  addRevoluteJoint(a: ActorId, b: ActorId, anchorA: Vec3Array, anchorB: Vec3Array, axisA: Vec3Array, axisB: Vec3Array, limits?: [number, number]): unknown;
  getRigidPose(id: ActorId): {position: Vec3Array; rotation: QuaternionArray} | undefined;
  /**
   * Set the linear velocity of a dynamic body, in m/s. Throws a RangeError
   * beyond {@link LINEAR_VELOCITY_LIMIT} and a TypeError for an unknown or
   * non-dynamic body, without changing the world.
   */
  setRigidVelocity(id: ActorId, velocity: Vec3Array): void;
  /**
   * Contact events since the last drain for the pairs where at least one body
   * was added with `contactEvents: true`: oldest step first and, within a
   * step, by collider creation order, ends before begins. At most
   * {@link CONTACT_EVENT_LIMIT} events are kept between two drains; `dropped`
   * counts the others, after which the host no longer knows which pairs touch.
   * A world without any reporting body returns no event and pays nothing.
   */
  drainContactEvents(): {events: ContactEvent[]; dropped: number};
  /** Throws while contact events are pending: drain them first, they are not saved. */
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
/** Web-only standalone convex solid; 4–32 distinct collider-local metre points. */
export type FixedConvexShape = {kind: 'convexHull'; points: readonly (readonly [number, number, number])[]};
/** Fixed solids only; no velocity, sensors, joints, or compound parts. */
export type FixedConvexBodySpec = Omit<RigidBodySpec, 'shape'|'fixed'|'kinematic'|'sensor'|'velocity'|'spin'|'linearDamping'|'angularDamping'> & {
  shape: FixedConvexShape; fixed: true; kinematic?: false; sensor?: never; velocity?: never;
};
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
  /** Dynamic bodies only. Initial world angular velocity in rad/s. */
  spin?: Vec3Array;
  /** Dynamic bodies only. Rates in 0..1000 per second, default 0. */
  linearDamping?: number; angularDamping?: number;
  /** Dynamic bodies only: `false` never puts it to sleep. See WorldDocument. */
  canSleep?: false;
  /** [membership, filter] unsigned 16-bit masks for physical collision pairs; both directions must match. Defaults to all bits. */
  collisionGroups?: CollisionGroups;
  /** A non-solid fixed primitive. See WorldDocument for journal support. */
  sensor?: true;
  /**
   * Report when the colliders of this body start and stop touching another
   * collider, through {@link PhysicsWorld.drainContactEvents}. One reporting
   * side is enough: a reporting body meets terrain tiles, the floor, actors
   * and bodies that do not report. On a sensor it reports entries and exits,
   * of kinematic bodies and actors too. Kept by a checkpoint.
   */
  contactEvents?: true;
}

/** Explicit admission permits a reviewed data conversion, not the old trajectory. */
export type CheckpointMigrationMode = 'accept-physics-change';
export const ACCEPT_PHYSICS_CHANGE: CheckpointMigrationMode;
export type CheckpointMigrationReport =
  | {readonly mode:'exact-producer'; readonly from:string; readonly to:string; readonly determinism:'same-producer-only'}
  | {readonly mode:'data-migration'; readonly from:string; readonly to:string; readonly sourceRevision?:string; readonly determinism:'not-guaranteed'};
export function planCheckpointMigration(snapshot: unknown): CheckpointMigrationReport;
export function migrateTrustedCheckpoint<T>(snapshot:T, options:{
  mode:CheckpointMigrationMode;
  restore:(snapshot:T, mode:CheckpointMigrationMode)=>{checkpoint():T; dispose?():void}|Promise<{checkpoint():T; dispose?():void}>;
}): Promise<{checkpoint:T;report:CheckpointMigrationReport}>;
export const PORTABLE_WORLD_JOURNAL_FORMAT:'this.world.journal/1';
export type PortableWorldJournal = {
  format:typeof PORTABLE_WORLD_JOURNAL_FORMAT; source:string; producer:string; tick:number;
  frames:import('./world.js').TickReceipt[]; final:unknown[];
};
export function exportWorldJournal(world:Awaited<ReturnType<typeof import('./world.js').createWorld>>):PortableWorldJournal;
export function replayWorldJournal(source:import('./world.js').WorldDocument,journal:PortableWorldJournal,options?:
  import('./scene-schema.js').SceneAssetOptions & {mode?:CheckpointMigrationMode;signal?:AbortSignal}):Promise<{
    checkpoint:import('./world.js').WorldSnapshot;
    report:{from:string;to:string;tick:number;firstReceiptDifference:number|null;finalMatches:boolean;determinism:'not-guaranteed'};
  }>;
