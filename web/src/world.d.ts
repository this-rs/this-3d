import type {CheckpointMigrationMode} from './index.js';
import type {Checkpoint, CollisionGroups, FixedConvexShape, RigidShape, Vec3Array, QuaternionArray} from './index.js';
import type {SceneAssetOptions,SceneV2} from './scene-schema.js';
export const WORLD_FORMAT: 'this.world/1';
export type WorldJoint = {a: string; b: string; anchorA: Vec3Array; anchorB: Vec3Array} & (
  {kind?: 'spherical'; axisA?: never; axisB?: never; axis?: never; limits?: never} |
  {kind: 'revolute'; axisA: Vec3Array; axisB: Vec3Array; axis?: never; limits?: never; options?: WorldHingeOptions} |
  {kind: 'prismatic'; axis: Vec3Array; limits: [number,number]; axisA?: never; axisB?: never}
);
/** At least one of `limits` and `motor`. */
export type WorldHingeOptions = {
  /** Stops in radians from the authored assembly: [min <= 0, max >= 0], within ±π. */
  limits?: [number, number];
  /** Velocity servo: rad/s (±100), N·m·s/rad, and a mandatory torque cap in N·m. */
  motor?: {velocity: number; damping: number; maxForce: number};
};
/** Read-only hinge diagnostic at the committed tick. */
export type WorldJointState = {
  joint: number; tick: number;
  /** Rotation of `b` relative to `a` about the hinge axis since assembly, in (-π, π]. */
  angle: number;
  /** Relative angular velocity about the hinge axis, rad/s. */
  angularVelocity: number;
  limits?: [number, number];
  /** `torque` is what the next step would apply, in N·m about the axis on `b`. */
  motor?: {targetVelocity: number; torque: number};
};
/** Torque applied during the tick and its work, torque × relative angle travelled, in J. */
export type MotorReceipt = {joint: number; torque: number; work: number};
/**
 * A sheet that fixed bodies share, in its own frame. It holds bodies off on the side from which its triangles run
 * counter-clockwise, and lets them through from the other. `heights` go z by z, then x by x: (cells x + 1) × (cells z + 1)
 * of them, over a grid centred on x and z.
 */
export type WorldSurface = {id: string} & BornSurface<number[]>;
/**
 * The same without a name, for one birth. A grid that is one tile of a wider ground goes on for `apron` more cells on
 * every side (at most 8): the first heights of its neighbours, by which what crosses the border finds one ground.
 */
export type BornSurface<Numbers = ArrayLike<number>> = {kind: 'mesh'; vertices: Numbers; triangles: Numbers} |
  {kind: 'heights'; heights: Numbers; cells: [number, number]; size: [number, number]; apron?: number};
/** A shape that queries see and the physics does not, in the frame of the capsule of its actor. */
export type WorldLimb = {id: string; shape: Exclude<RigidShape, {kind: 'compound'}> | FixedConvexShape; position?: Vec3Array; rotation?: QuaternionArray};
export type WorldDocument = {
  format: typeof WORLD_FORMAT; seed?: number; scene: SceneV2;
  simulation?: {
    gravity?: Vec3Array;
    /** Precision runs 12 rigid substeps, 2 solver sweeps and 120 Hz dynamic contacts. Default standard. */
    solver?: 'standard'|'precision';
    /** A body that moves is taken out once it is below this height of the document, −1e6..0 m (default −4). */
    belowWorld?: number;
    terrain?: {vertices: number[]; triangles: number[]};
    /** At most 64, each named by the `surface` shapes of fixed bodies. */
    surfaces?: WorldSurface[];
    actors?: {id: string; radius?: number; /** Half the straight part of its upright capsule, 0.02..2 m (default 0.2). */ halfHeight?: number;
      speed?: number; sight?: number; spawnJitter?: number; jumpSpeed?: number; /** At most 16. */ limbs?: WorldLimb[]}[];
    bodies?: (({id: string; shape: RigidShape;
      activation?: never; resizeBox?: never; velocity?: Vec3Array; density?: number; friction?: number; restitution?: number;
      collisionGroups?: CollisionGroups} & (
        {mode: 'dynamic';
          /** Initial world angular velocity in rad/s. */
          spin?: Vec3Array;
          /** Ambient linear and angular damping rates, each in 0..1000 per second. */
          linearDamping?: number; angularDamping?: number;
          /** A body slower than 0.1 m/s for half a second may sleep, even on a shallow slope. False keeps it awake. */
          canSleep?: false} |
        {mode: 'fixed'|'kinematic'; canSleep?: never; spin?: never; linearDamping?: never; angularDamping?: never}
      ) & (
        {sensor?: never; transit?: never} |
        {sensor: true; mode: 'fixed'; shape: Exclude<RigidShape,{kind:'compound'}>; transit?: never} |
        {sensor: true; mode: 'fixed'; shape: {kind:'sphere';radius:number}; transit:'kinematic-sphere'}
      )) |
      /**
       * Physically absent until committed by the host; the collider is exactly the unscaled root primitive.
       * Joints link it to other reserved bodies, with which it is born and retired, or to a fixed body.
       */
      {id:string; mode:'dynamic'; activation:'host'; shape:{kind:'sphere';radius:number}|{kind:'box';halfExtents:Vec3Array}|{kind:'capsule';radius:number;halfHeight:number}} |
      /**
       * Static collision that the host may publish, retire and publish again at tick boundaries, itself or as copies: any
       * solid that does not move, a surface included, on an unscaled scene root, and in no joint.
       */
      {id:string; mode:'fixed'; activation:'streamed'; shape:RigidShape | FixedConvexShape | {kind:'surface';surface:string};
       friction?:number; restitution?:number; collisionGroups?:CollisionGroups} |
      /** Actor-free world; unscaled root primitive matches a fixed, unjointed single cuboid. */
      {id:string; mode:'fixed'; resizeBox:true; shape:{kind:'box';halfExtents:Vec3Array};
       activation?:never; sensor?:never; transit?:never; friction?:number; restitution?:number;
       collisionGroups?:CollisionGroups} |
      /** Web-only fixed convex solid with an unscaled, non-instanced scene root. */
      {id:string; mode:'fixed'; shape:FixedConvexShape;
        activation?:never; sensor?:never; transit?:never; resizeBox?:never; velocity?:never;
        density?:number; friction?:number; restitution?:number; collisionGroups?:CollisionGroups} |
      /** A surface of the document where its unscaled scene root stands. */
      {id:string; mode:'fixed'; shape:{kind:'surface';surface:string};
        activation?:never; sensor?:never; transit?:never; resizeBox?:never; velocity?:never;
        density?:number; friction?:number; restitution?:number; collisionGroups?:CollisionGroups})[];
    paths?: {id: string; keys: {tick: number; position: Vec3Array}[]}[];
    joints?: WorldJoint[];
  };
};
export type Intent = {actor: string; observedAt: number; move: [number,number]; jump?: boolean};
/** One trusted-host wrench at the current, pre-step tick, in world-space N/N·m. */
export type RigidBodyReference = {body: string; generation: number};
export type BodyWrench = {body: string; atTick: number; generation?: number} & (
  {force: Vec3Array; torque?: Vec3Array} | {force?: Vec3Array; torque: Vec3Array}
);
export type AppliedBodyWrench = {body: string; atTick: number; generation?: number; force: Vec3Array; torque: Vec3Array};
/** Current trusted-host dynamic state; values are detached from the world. */
export type RigidBodyKinematics = {
  id: string;
  tick: number;
  /** Kilograms. */
  mass: number;
  /** World centre of mass in metres, not necessarily the body's authored origin. */
  centerOfMass: Vec3Array;
  /** World centre-of-mass velocity in m/s. */
  linearVelocity: Vec3Array;
  /** Right-handed world angular velocity in rad/s. */
  angularVelocity: Vec3Array;
  /** World effective inverse angular inertia, row-major, in 1/(kg·m²). */
  worldInverseInertia: [Vec3Array, Vec3Array, Vec3Array];
};
export type WorldTargetFamily = 'bodies' | 'actors' | 'limbs' | 'terrain';
/**
 * Names the families of colliders a query reads. Hits then carry their `kind`. Whatever the order
 * given here, bodies are read first by ID, then actors by ID, then their limbs as declared, then the ground.
 */
export type WorldQueryFamilies = {
  /** One to four distinct families. `mode` and `excludeBodyIds` narrow the bodies only. */
  targets: readonly WorldTargetFamily[];
  /** Distinct actor IDs to omit, for instance the actor asking. */
  excludeActorIds?: readonly string[];
  /** Where limbs are now, by actor and limb, in the frame of the capsule. One that is not named is where the document put it. */
  limbPoses?: {readonly [actor: string]: {readonly [limb: string]: {position?: Vec3Array; rotation?: QuaternionArray}}};
};
/** An actor's capsule, one of its limbs, or the ground the world was created with (`id` is `ground`). */
export type WorldOtherTarget = {kind: 'actor'; id: string} | {kind: 'limb'; id: string; limb: string} | {kind: 'terrain'; id: 'ground'};
/** Trusted-host finite ray in world space; direction need not be normalized. */
export type WorldRay = {
  origin: Vec3Array; direction: Vec3Array; maxDistance: number;
  mode?: WorldBodyMode; excludeBodyIds?: readonly string[];
  /** Read only what a collider on these layers would meet, both ways. */
  collisionGroups?: CollisionGroups;
};
/** Nearest rigid body surface at the committed tick. Distances are in metres. */
export type WorldRayHit = {
  id: string;
  tick: number;
  distance: number;
  position: Vec3Array;
  /** Unit world-space surface normal, oriented against the ray. */
  normal: Vec3Array;
};
/** A ray hit of a query that named `targets`. */
export type WorldFamilyRayHit = Omit<WorldRayHit, 'id'> & ({kind: 'body'; id: string} | WorldOtherTarget);
export type WorldBodyMode = 'fixed' | 'dynamic' | 'kinematic';
export type WorldSphereOverlap = {
  /** World centre and radius in metres. */
  center: readonly [number, number, number];
  radius: number;
  mode?: WorldBodyMode;
  /** Distinct IDs of authored bodies to omit. */
  excludeBodyIds?: readonly string[];
  /** Read only what a collider on these layers would meet, both ways. */
  collisionGroups?: CollisionGroups;
  /** Body hit limit, 1–256 (default 32). */
  maxHits?: number;
};
export type WorldSphereOverlapResult = {
  tick: number;
  /** In lexical ID order; parts are zero-based authored indexes (0 for a primitive). */
  hits: {id: string; mode: WorldBodyMode; parts: number[]}[];
  /** True when at least one further matching body was omitted. */
  truncated: boolean;
};
/** An overlap result of a query that named `targets`: bodies with their parts, then actors, then the ground. */
export type WorldFamilyOverlapResult = {
  tick: number;
  hits: ({kind: 'body'; id: string; mode: WorldBodyMode; parts: number[]} | WorldOtherTarget)[];
  truncated: boolean;
};
export type WorldSphereSweep = Omit<WorldSphereOverlap,'maxHits'> & {
  direction: readonly [number, number, number];
  /** Maximum travel of the sphere centre in metres. Direction is normalized. */
  maxDistance: number;
};
/** Optional unit quaternion [x,y,z,w] (within 1e-6, then normalized); identity by default. */
type WorldVolumeRotation = {rotation?: QuaternionArray};
/** Oriented box volume in world metres; same filters and limits as the sphere overlap. */
export type WorldBoxOverlap = Omit<WorldSphereOverlap,'radius'> & WorldVolumeRotation & {halfExtents: Vec3Array};
/** Capsule volume along its local Y axis, as for authored capsule colliders. */
export type WorldCapsuleOverlap = WorldSphereOverlap & WorldVolumeRotation & {halfHeight: number};
type WorldVolumeTravel = {
  direction: readonly [number, number, number];
  /** Maximum travel of the volume centre in metres. Direction is normalized; the rotation is fixed. */
  maxDistance: number;
};
export type WorldBoxSweep = Omit<WorldBoxOverlap,'maxHits'> & WorldVolumeTravel;
export type WorldCapsuleSweep = Omit<WorldCapsuleOverlap,'maxHits'> & WorldVolumeTravel;
export type WorldSphereSweepHit = {
  id: string;
  mode: WorldBodyMode;
  part: number;
  tick: number;
  /** Travel of the sphere centre in metres; zero for starting overlap. */
  distance: number;
  /** World centre of the sphere at impact, not a surface contact point. */
  center: Vec3Array;
} & (
  {initialOverlap: true; normal: null} |
  {initialOverlap: false; normal: Vec3Array}
);
/** A sweep hit of a query that named `targets`. An actor or the ground has no `mode` and no `part`. */
export type WorldFamilySweepHit = ({kind: 'body'; id: string; mode: WorldBodyMode; part: number} | WorldOtherTarget) & {
  tick: number;
  distance: number;
  center: Vec3Array;
} & (
  {initialOverlap: true; normal: null} |
  {initialOverlap: false; normal: Vec3Array}
);
/** Any convex shape, a compound of them, or a closed surface of 4 to 1024 triangles facing outwards, taken as the volume it encloses. */
export type WorldQueryShape = RigidShape | FixedConvexShape | {kind: 'mesh'; vertices: number[]; triangles: number[]};
export type WorldOverlap = Omit<WorldSphereOverlap, 'radius'> & WorldVolumeRotation & {shape: WorldQueryShape};
/** Going, turning, or both. `turn` is a rotation vector in radians, a full turn at most, done at a steady pace about `center`. */
export type WorldSweep = Omit<WorldOverlap, 'maxHits'> & (
  WorldVolumeTravel & {turn?: Vec3Array} | {turn: Vec3Array; direction?: never; maxDistance?: never});
/** What a general sweep tells besides: how much of the way was done, how the volume is turned there, and a point of what it met. */
export type WorldSweepTouch = {share: number; rotation: QuaternionArray; point: Vec3Array | null};
export type WorldSweepAll<Hit> = {tick: number; /** Each target once, nearest first; those met together in the order of the world. */ hits: Hit[]; truncated: boolean};
export type PointSpringSpec = {
  body: string;
  /** Material point in authored body-local metres, relative to the pose origin, not COM. */
  localAnchor: readonly [number, number, number];
  /** Target in world metres; optional target velocity is in world m/s. */
  target: readonly [number, number, number];
  targetVelocity?: readonly [number, number, number];
  /** N/m and N·s/m respectively. */
  stiffness: number;
  damping: number;
  /** Caps on the resulting force (N) and COM moment (N·m). */
  maxForce: number;
  maxTorque: number;
};
export type Pose = {id: string; position: Vec3Array; rotation: QuaternionArray};
export type Observation = {tick: number; /** Where the frame of the world stands, once it was moved: everything here is told from there. */ origin?: Vec3Array; self: Pose; visible: Pose[]};
/** Trusted-host resize for a matching fixed, unsensored, unjointed cuboid. */
export type HostBoxResize = {body:string; atTick:number; halfExtents:Vec3Array};
export type WorldBoxGeometry = Pose & {tick:number; halfExtents:Vec3Array};
/** What a dynamic body is born as, when that is not its model. What it does not say is as in its model. */
export type BornSolid = {shape: RigidShape; density?: number; friction?: number; restitution?: number};
/**
 * Optional birth pose in world metres and a unit quaternion; defaults to the authored node pose.
 * With `like`, `body` is an identity the document does not name: a copy of that reserved body, which
 * no joint holds. Bodies linked by joints are born in one batch, or not at all. A streamed body whose
 * shape is a surface may bring its own, for that life only; a dynamic one may be thrown (`velocity`, m/s),
 * turning (`spin`, rad/s), and be another `solid` than its model.
 */
export type HostSpawn = {body:string; like?:string; atTick:number; position?:Vec3Array; rotation?:QuaternionArray; surface?:BornSurface; velocity?:Vec3Array; spin?:Vec3Array; solid?:BornSolid};
export type Spawn = {id:string; tick:number; like?:string; position:Vec3Array};
/** An identity the document does not name, while the world holds it. */
export type AdmittedBody = {id:string; like:string; generation:number};
export type HostDespawn = {body: string; atTick: number; generation?: number};
export type Despawn = {id: string; tick: number; reason: 'below-world'|'outside-world'|'host-request';position: Vec3Array};
/** A sampled overlap transition, or an opt-in complete kinematic sphere passage during this tick. */
export type SensorEvent = {sensor: string; body: string; kind: 'enter'|'exit'|'transit'};
export type TickReceipt = {tick: number; /** Where the frame of the world stands, when it was asked for in this tick or is not where it began. */ origin?: Vec3Array; commands: Intent[]; events: {id: string; blocked: boolean; grounded: boolean; position: Vec3Array; jump?: 'launched'|'unsupported'|'disabled'; ceilingHit?: true}[];despawned: Despawn[]; wrenches?: AppliedBodyWrench[]; motors?: MotorReceipt[]; despawns?: HostDespawn[]; spawns?: HostSpawn[]; spawned?: Spawn[]; sensorEvents?: SensorEvent[]; boxResizes?: HostBoxResize[]};
export type WorldSnapshot = {format: 'this.world.snapshot/2'; source: string; physics: Checkpoint; actorVelocity: [string,number][];despawned: Despawn[]; spawned?: Birth[]; /** Taken when the backend had moved on from the contacts of the last step: a birth or a departure ended it, or none was taken. */ contactsMoved?: true};
/** What a world remembers of a birth: where one that does not move by itself stands, told from the document, and the surface or the solid it brought. */
export type Birth = {id: string; tick: number; like?: string; at?: Vec3Array; surface?: BornSurface<number[]>; solid?: BornSolid};
export const VISIBLE_FORMAT: 'this.visible/1';
/** How far the frame of a world may be put from where it began, in metres. */
export const ORIGIN_LIMIT: 10_000_000;
/**
 * A world as anyone can read it, in plain numbers and by ID: where everything is and how it moves, what was born and
 * what is gone. Two worlds built from it are the same to the bit; the one that told it is not quite the same, for what
 * its solver remembers of the last contacts is not told.
 */
export type VisibleState = {format: 'this.visible/1'; tick: number;
  /** Where the frame of the world stands, if it is not where it began: everything here is told from there. */
  origin?: Vec3Array;
  /** `position` as `pose` gives it; `fall`, the vertical speed the actor carries, in m/s. */
  actors: {id: string; position: Vec3Array; fall: number}[];
  /** Every body that can move or was published by the host; `velocity` and `spin` for the dynamic ones. */
  bodies: {id: string; position: Vec3Array; rotation: [number, number, number, number]; velocity?: Vec3Array; spin?: Vec3Array}[];
  born?: Birth[]; gone?: Despawn[]; boxes?: {id: string; halfExtents: Vec3Array}[]};
export {validateWorldDocument} from './world-document.js';
export type {DocumentPlace} from './world-document.js';

/** One side of a pair of solids. The ground, flat or a mesh, is `{kind: 'terrain', id: 'ground'}`. */
export type WorldSolid = {kind: 'body' | 'actor'; id: string} | {kind: 'terrain'; id: 'ground'};
/**
 * A solid as `around` tells it. One that can move says how it does: `velocity` and `spin` about `center`, world space.
 * A surface is the triangles of it that are there, nine numbers each, in the order that faces out.
 */
export type WorldSolidAround = {part: number} & (WorldOtherTarget | {kind: 'body'; id: string}) & (
  {shape: Exclude<RigidShape, {kind: 'compound'}> | FixedConvexShape; position: Vec3Array; rotation: QuaternionArray; velocity?: Vec3Array; spin?: Vec3Array; center?: Vec3Array; triangles?: undefined} |
  {triangles: Float64Array; shape?: undefined});
export type WorldAround = {
  center: Vec3Array; halfExtents: Vec3Array;
  /** Also those that their present speed would bring there in so many seconds, 0 to 1. */
  within?: number;
  /** Refused beyond: 1..1048576 (default 65536). */
  maxTriangles?: number;
  mode?: WorldBodyMode; excludeBodyIds?: readonly string[]; collisionGroups?: CollisionGroups;
} & Partial<WorldQueryFamilies>;
/** Pairs of solids no further apart than `margin` at the committed poses, one of them at least able to move. */
export type WorldTouching = {
  tick: number;
  margin: number;
  /**
   * In the order of the bodies by ID, then the actors, then the ground. `distance` is in metres, negative inside
   * one another; that of a body to a mesh is to its nearest triangle. Sensors are not solids.
   */
  pairs: {a: WorldSolid; b: WorldSolid; distance: number}[];
};
export type WorldContactPoint = {
  /** On the surface of `a`, at its committed pose. */
  position: [number, number, number];
  /** Unit, from `a` to `b`. */
  normal: [number, number, number];
  /** Between the two points that met, along the normal, at the committed poses. */
  distance: number;
  /** N·s given to `b` along the normal during the last step. Between two convex shapes only. */
  impulse?: number;
};
export type WorldContact = {
  /** `part` is the index of the collider in a compound body. */
  a: WorldSolid & {part?: number};
  b: WorldSolid & {part?: number};
  /** Both sides were asleep or fixed: the solver did not run for them, and nothing was applied. */
  asleep?: true;
  /**
   * What the solver gave `b` along the normals during the last step, in N·s; `a` was given the opposite. Friction is
   * not in it: the backend does not tell it. Null when the backend no longer knows: against a mesh, after a restore.
   */
  impulse: [number, number, number] | null;
  /**
   * Against a mesh the backend tells a total that can also count a point it left out this time, with what that
   * point had received before. False when that is possible, and when `impulse` is null.
   */
  exact: boolean;
  points: WorldContactPoint[];
};
export type WorldContacts = {
  tick: number;
  /**
   * False when nothing is known of the last step: the world has not taken one, or was restored from a checkpoint
   * taken at a tick that ended with a birth or a departure. No contact is then told, rather than some of them.
   */
  solved: boolean;
  contacts: WorldContact[];
  truncated: boolean;
};
/** Milliseconds by the clock the world was given. The parts from `admit` to `report` add up to `total`. */
export type WorldProfile = {
  tick: number;
  total: number;
  /** Commands checked. */
  admit: number;
  /** Paths and actors moved. */
  actors: number;
  /** Forces applied and the physics backend run. */
  solve: number;
  /** Departures and births, and the queries refreshed for them. */
  settle: number;
  /** Sensors. */
  sense: number;
  /** Receipt and journal. */
  report: number;
  /** The backend's own breakdown of its step, by its own clock: broad and narrow phase, solver, swept bodies. */
  backend: {step: number; broad: number; narrow: number; solver: number; sweep: number};
};
export function createWorld(source: WorldDocument, options?: SceneAssetOptions & {snapshot?: WorldSnapshot; /** Start from a visible state of this document, instead of a snapshot. Refused if it does not hold exactly what the document says a world holds. */ visible?: VisibleState; checkpointMigration?: CheckpointMigrationMode; journalLimit?: number; /** Keep the account of the contacts of each step, for `contacts()`. Changes nothing of the run (default false). */ contacts?: boolean; /** A clock, in milliseconds, for `profile()`: `() => performance.now()`. Changes nothing of the run. */ profile?: () => number}): Promise<{
  readonly tick: number;
  /** Where the frame of the world stands in that of its document, in whole metres: poses, queries, events and commands are told from there. */
  readonly origin: Vec3Array;
  /** In m/s², straight down. */
  readonly gravity: Readonly<Vec3Array>;
  readonly journalStartTick: number;
  pose(id: string): Pose | undefined;
  /** Pose and actual cuboid dimensions from one committed physics revision; detached. */
  boxGeometry(id: string): WorldBoxGeometry | undefined;
  /** Identities the document does not name, by ID. */
  admitted(): AdmittedBody[];
  /** Strictly matches the authored scene document used to construct this world. */
  /** Resolve the live dynamic body's generation (authored = 0, hosted = birth tick). */
  rigidBodyReference(id: string): RigidBodyReference | undefined;
  rigidBodyKinematics(id: string): RigidBodyKinematics | undefined;
  /** Rotational kinetic energy and spin angular momentum about the centre of mass, in world axes (kg·m²/s). */
  rigidBodySpin(id: string): {rotationJ: number; angularMomentum: Vec3Array} | undefined;
  /** Revolute joints only, by index in `simulation.joints`; undefined once an endpoint has left the world. */
  jointState(index: number): WorldJointState | undefined;
  /** Sample a detached current-tick soft point handle; applies nothing. */
  pointSpring(spec: PointSpringSpec): AppliedBodyWrench;
  /** With `targets`: authored bodies, actors and the ground, each hit named by its `kind`. Without: authored bodies only, never renderables. */
  raycast(query: WorldRay & WorldQueryFamilies): WorldFamilyRayHit | undefined;
  raycast(query: WorldRay): WorldRayHit | undefined;
  /** Query authored simulation rigid bodies, not actors, implicit terrain or renderables. */
  overlapSphere(query: WorldSphereOverlap & WorldQueryFamilies): WorldFamilyOverlapResult;
  overlapSphere(query: WorldSphereOverlap): WorldSphereOverlapResult;
  /** Sweep against committed authored bodies; returns the first hit or undefined. */
  sweepSphere(query: WorldSphereSweep & WorldQueryFamilies): WorldFamilySweepHit | undefined;
  sweepSphere(query: WorldSphereSweep): WorldSphereSweepHit | undefined;
  /** Oriented box against committed authored bodies; same result contract as overlapSphere. */
  overlapBox(query: WorldBoxOverlap & WorldQueryFamilies): WorldFamilyOverlapResult;
  overlapBox(query: WorldBoxOverlap): WorldSphereOverlapResult;
  /** Local-Y capsule against committed authored bodies; same result contract as overlapSphere. */
  overlapCapsule(query: WorldCapsuleOverlap & WorldQueryFamilies): WorldFamilyOverlapResult;
  overlapCapsule(query: WorldCapsuleOverlap): WorldSphereOverlapResult;
  /** Translate an oriented box; first hit with a world-space normal, or undefined. */
  sweepBox(query: WorldBoxSweep & WorldQueryFamilies): WorldFamilySweepHit | undefined;
  sweepBox(query: WorldBoxSweep): WorldSphereSweepHit | undefined;
  /** Translate a local-Y capsule; first hit with a world-space normal, or undefined. */
  sweepCapsule(query: WorldCapsuleSweep & WorldQueryFamilies): WorldFamilySweepHit | undefined;
  sweepCapsule(query: WorldCapsuleSweep): WorldSphereSweepHit | undefined;
  /** Any volume against committed authored bodies; same result contract as overlapSphere. */
  overlap(query: WorldOverlap & WorldQueryFamilies): WorldFamilyOverlapResult;
  overlap(query: WorldOverlap): WorldSphereOverlapResult;
  /** The first touch of any volume that goes, turns, or does both. */
  sweep(query: WorldSweep & WorldQueryFamilies): WorldFamilySweepHit & WorldSweepTouch | undefined;
  sweep(query: WorldSweep): WorldSphereSweepHit & WorldSweepTouch | undefined;
  /** The first touch with each target on the way, as if the others were not there. */
  sweepAll(query: WorldSweep & WorldQueryFamilies & {maxHits?: number}): WorldSweepAll<WorldFamilySweepHit & WorldSweepTouch>;
  sweepAll(query: WorldSweep & {maxHits?: number}): WorldSweepAll<WorldSphereSweepHit & WorldSweepTouch>;
  /** Every pair of solids that touch, in one pass. `margin` is 0..0.1 m (default 0.002); for a pair an actor is in, it counts from the 2 cm its capsule floats above its ground. */
  touching(query?: {margin?: number}): WorldTouching;
  /**
   * The solids whose bounds meet a box, as plain numbers: for whoever measures them all himself, many times in a tick.
   * The bodies alone unless `targets` says otherwise. The shapes and arrays told are not to be written to.
   */
  around(query: WorldAround): {tick: number; solids: WorldSolidAround[]};
  /** What the solver did with each contact during the last step. Refused by a world created without `contacts: true`. `maxContacts` is 1..4096 (default 1024). */
  contacts(query?: {of?: string; maxContacts?: number}): WorldContacts;
  /** Where the time of the last step went; null before any, or for a world created without `profile`. */
  profile(): WorldProfile | null;
  /**
   * `origin` moves the frame first, to whole metres at most ten million from where it began: everything stays where it is,
   * with the same speeds, at rest what was at rest, and is told from there on, what is asked for in this tick included.
   */
  step(commands?: Intent[], options?: {origin?: Vec3Array; wrenches?: BodyWrench[]; despawns?: HostDespawn[]; spawns?: HostSpawn[];boxResizes?:HostBoxResize[]}): TickReceipt;
  /** Why a body of the document is gone. An admitted identity is forgotten: its removal is in the receipt only. */
  removal(id: string): Despawn | undefined;
  actor(id: string): {observe(): Observation; intent(move: [number,number], observedAt: number, options?: {jump?: boolean}): Intent};
  checkpoint(): WorldSnapshot;
  /** The state of this tick as anyone can read it; detached. */
  visible(): VisibleState;
  journal(): TickReceipt[];
  dispose(): void;
}>;
