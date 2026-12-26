import type {EntityRecord} from '../src/entities.js';
import type {BodyWrench, Despawn, Intent, Pose, RigidBodyKinematics, TickReceipt, WorldContacts, WorldDocument, WorldJointState, WorldProfile} from '../src/world.js';

export const PROBE_KINDS: readonly ['raycast', 'overlapSphere', 'overlapBox', 'overlapCapsule', 'sweepSphere', 'sweepBox', 'sweepCapsule', 'overlap', 'sweep', 'sweepAll'];
export type ProbeKind = typeof PROBE_KINDS[number];
export const MAX_PROBES: number;
export const MAX_MARGIN: number;
export const DEFAULT_MARGIN: number;
export const DEFAULT_CAPTURE_BYTES: number;
export const MAX_TRACE: number;

/** What the inspector reads. Only `tick` and `pose` are needed; a read that is missing makes the captures that need it unavailable. */
export type InspectedWorld = {
  readonly tick: number;
  pose(id: string): Pose | undefined;
  step?(commands?: Intent[], options?: {wrenches?: BodyWrench[]; [option: string]: unknown}): TickReceipt;
  [read: string]: any;
};

export type InspectedEntity = {
  id: string;
  lifetime: EntityRecord['lifetime'];
  /** Names of the entity's components in the document. */
  components: string[];
  /** Whether the world holds it at this tick. */
  present: boolean;
  pose?: {position: [number, number, number]; rotation: [number, number, number, number]};
  /** Dynamic bodies only. */
  kinematics?: RigidBodyKinematics;
  generation?: number;
  removal?: Despawn;
};

/**
 * Pairs no further apart than `margin` at the committed poses, by name: `world.touching` when the world offers it.
 * A view that does not is asked once per moving body: spheres, boxes and capsules only, no actor, and no ground but
 * the implicit flat one.
 */
export type TouchingPairs = {
  margin: number;
  /** `[a, b]` with `a < b`, in order, bodies and actors. A pair of two fixed bodies is never listed; sensors are not either. */
  pairs: [string, string][];
  /** What touches the ground; null when a view without `touching` has a terrain. */
  grounded: string[] | null;
  /** Moving bodies a view without `touching` could not be asked about. */
  skipped: string[];
  /** In such a view, a body touched more than 64 others. */
  truncated: boolean;
};

/** The box around all that a body or an actor touches the others with, in the frame of the world. */
export type InspectedBounds = {id: string; min: [number, number, number]; max: [number, number, number]};

/** A joint of the document, by its index in `simulation.joints`. */
export type InspectedJoint = {joint: number; kind: 'spherical' | 'revolute' | 'prismatic'; a: string; b: string} & (
  /** One of its two bodies has left the world. */
  {present: false} |
  {
    present: true;
    /** Where it holds `a`, in the frame of the world. */
    at: [number, number, number];
    /** How far `b` is from where the joint has it, in metres: from that point, or from the axis along which it slides. */
    apart: number;
    /** The direction about which it turns, or along which it slides. */
    axis?: [number, number, number];
    /** How far `b` leans from the direction that the joint has it in, in radians: about the axis of a hinge it may turn. */
    lean?: number;
    /** How far `b` has slid along the axis, in metres. `limits` are then those of the travel. */
    travel?: number;
  } & Partial<Omit<WorldJointState, 'joint' | 'tick'>>);

export type RigidMomentum = {
  /** Linear momentum in kg·m/s, in world axes. */
  linearMomentum: [number,number,number];
  /** Spin plus orbital angular momentum about the document origin, kg·m²/s. */
  angularMomentum: [number,number,number];
};
/** Joules for all live dynamic bodies, including host copies. Centres use document coordinates. */
export type RigidEnergy = RigidMomentum & {
  tick: number;
  translationJ: number;
  rotationJ: number;
  potentialJ: number;
  totalJ: number;
  bodies: (RigidMomentum & {id:string; generation:number; center:[number,number,number]; translationJ:number; rotationJ:number; potentialJ:number})[];
};
/** Same population on adjacent ticks. Throws for external torques. Residual includes unmeasured work. */
export function rigidEnergyChange(before:RigidEnergy,receipt:TickReceipt,after:RigidEnergy): {
  changeJ:number;forceWorkJ:number;motorWorkJ:number;residualJ:number;
};

export type CaptureRequest = {
  energy?: boolean;
  entities?: boolean;
  /** One box for each body and actor that the world holds, whoever was admitted since included; sensors have none. */
  bounds?: boolean;
  contacts?: boolean;
  /** What the solver did with each contact, for a world created with `contacts: true`. */
  solver?: boolean;
  joints?: boolean;
  /** Named queries of the world, at most 64. */
  probes?: readonly {id: string; kind: ProbeKind; query: object}[];
  resources?: boolean;
};
export type Capture = {
  status: 'ok';
  tick: number;
  energy?: RigidEnergy;
  entities?: InspectedEntity[];
  bounds?: InspectedBounds[];
  contacts?: TouchingPairs;
  solver?: WorldContacts;
  joints?: InspectedJoint[];
  /** `result` is the world's own answer, or null when it found nothing. */
  probes?: {id: string; kind: ProbeKind; result: unknown}[];
  resources?: {
    entities: number; present: number;
    bodies: {fixed: number; dynamic: number; kinematic: number};
    sensors: number; actors: number; joints: number; nodes: number; materials: number; textures: number;
    /** Binary physics state plus the JSON of the rest. */
    checkpointBytes: number;
  };
  /** Size of this capture as JSON, and the wall time it took by the inspector's clock. */
  cost: {bytes: number; millis: number};
};
export type UnavailableCapture = {
  status: 'unavailable';
  /** The tick at which it was attempted, when it could be read. */
  tick: number | null;
  /** Starts with `over budget:` or `failed:`. */
  reason: string;
};

export type InspectorReport = {
  capture: {ok: number; unavailable: number; maxBytes: number; totalMillis: number; maxMillis: number; reasons: {[kind: string]: number}};
  /** Steps taken through `inspector.step`. `timed` counts those whose clock readings were usable. */
  engine: {ticks: number; timed: number; totalMillis: number; maxMillis: number; overBudget: number[];
    /** For a world created with a clock: the milliseconds of `WorldProfile`, added up over `steps`. */
    parts?: {steps: number; backend: WorldProfile['backend']} & Omit<WorldProfile, 'tick' | 'backend'>};
};

/**
 * Watch a world through its read-only calls. `document` is the document it was created from.
 * Nothing the inspector does reaches the world; a capture that cannot be taken is returned as
 * `unavailable`, never thrown.
 */
export function createWorldInspector(world: InspectedWorld, document: WorldDocument, options?: {
  /** How close counts as touching, 0..0.1 m (default 0.002). */
  margin?: number;
  /**
   * Per capture. `bytes` defaults to 262,144; `millis` is unlimited unless given, and is looked at between two reads: a
   * capture stops at the first that finds it spent, but one read is never interrupted. Not charged to the engine.
   */
  budget?: {bytes?: number; millis?: number};
  /** Wall time allowed to one step; ticks beyond it are listed in the report. Not charged to captures. */
  engineMillis?: number;
  /** Milliseconds. Default `performance.now`. */
  now?: () => number;
}): {
  capture(request?: CaptureRequest): Capture | UnavailableCapture;
  /** `world.step` with its wall time noted: the receipt is the world's own, and its errors are too. */
  step(commands?: Intent[], options?: {wrenches?: BodyWrench[]; [option: string]: unknown}): TickReceipt;
  report(): InspectorReport;
};

/**
 * The first record at which two traces part, or null. A trace lists records with a `tick` in order:
 * receipts, captures, checkpoints. Typed arrays are compared element by element; `ignore` names
 * top-level fields to leave out, such as a capture's `cost`; numbers no further apart than `tolerance` (default 0)
 * are the same, for traces of engines that round differently.
 */
export function firstDivergence(a: readonly unknown[], b: readonly unknown[], options?: {ignore?: readonly string[]; tolerance?: number}):
  {tick: number | null; index: number; path: string; a: unknown; b: unknown} | null;
