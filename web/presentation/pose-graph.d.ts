import type {BlendedPose, Pose, PoseQuat, PoseVec3} from './pose-blend.js';

export const GRAPH_FORMAT: 'this.pose-graph/1';
export const MAX_CLIPS: number;
export const MAX_CLIP_KEYS: number;
export const MAX_CLIP_TICKS: number;
export const MAX_MORPHS: number;
export const MAX_MARKS: number;
export const MAX_PARAMETERS: number;
export const MAX_EVENTS: number;
export const MAX_SMOOTH_TICKS: number;
export const MAX_STATES: number;
export const MAX_TRANSITIONS: number;
export const MAX_CONDITIONS: number;
export const MAX_BLEND_SAMPLES: number;
export const MAX_GRID: number;
export const MAX_FADE_TICKS: number;
export const MAX_FADE_DEPTH: number;
export const MAX_JOURNAL: number;
export const MAX_TICK: number;

/** Bones parent first. Local frames follow glTF: right-handed, metres, quaternions `[x, y, z, w]`. */
export type Rig = {
  bones: readonly {
    name: string;
    /** A bone listed earlier. Omitted: a root. */
    parent?: string;
    /** Local values when a pose says nothing. Default: no rotation, no offset, its own size. */
    rest?: {rotation?: PoseQuat; position?: PoseVec3; scale?: PoseVec3};
  }[];
};

/** Named weights within 0..1. A morph a clip does not weigh counts as 0 when blended. */
export type Morphs = {readonly [name: string]: number};

export type PoseClip = {
  /** Duration in ticks, 1..MAX_CLIP_TICKS. */
  length: number;
  /** Start again every `length` ticks. Default false: the last key is held. */
  loop?: boolean;
  /**
   * First key at tick 0, strictly increasing, none after `length`. Every key poses the same bones and
   * channels. Rotations take the shortest arc between keys; positions, scales and morphs are linear.
   */
  keys: readonly {tick: number; pose: Pose; morphs?: Morphs}[];
};

export type GraphState =
  | {clip: string}
  /** One axis: the two neighbouring samples are blended; the value is clamped to their range. */
  | {blend: {parameter: string; samples: readonly {at: number; clip: string}[]; sync?: boolean}}
  /** Two axes on a grid: `clips[j][i]` sits at `(xs[i], ys[j])`; blended along x, then along y. */
  | {grid: {parameters: readonly [string, string]; xs: readonly number[]; ys: readonly number[]; clips: readonly (readonly string[])[]; sync?: boolean}}
  /**
   * Two axes, samples anywhere: the three around a place are blended, by their share of it; outside,
   * the nearest place of the outline. At least three samples, not on one line.
   */
  | {space: {parameters: readonly [string, string]; samples: readonly {at: readonly [number, number]; clip: string}[]; sync?: boolean}};
// `sync`: the clips, which must all loop, go round together whatever their lengths. The state carries where they are.

export type GraphTransition = {
  /** A state, or `*` for any: then not the state it leads to, unless `restart`. */
  from: string;
  to: string;
  /** Fade length in ticks, 0..MAX_FADE_TICKS; 0 is a cut. */
  ticks: number;
  /** Default linear. */
  ease?: 'linear' | 'smooth';
  /** All must hold. Bounds are strict. An event holds on the tick it is given with, and on no other. */
  when?: readonly ({parameter: string; above: number} | {parameter: string; below: number} | {event: string})[];
  /** The state has lasted at least this many ticks. */
  afterTicks?: number;
  /** The state's clip (one clip, not looping) has reached its last tick. */
  atEnd?: true;
  /** Starts the state again when it is already in it. */
  restart?: true;
  /** The fade starts from the pose of its first tick held still, not from a state that goes on. */
  freeze?: true;
};

export type PoseGraphDocument = {
  format: 'this.pose-graph/1';
  rig: Rig;
  clips: {readonly [name: string]: PoseClip};
  /**
   * Host inputs. A value outside `min..max` is clamped; a missing one takes `default`. With `smooth`,
   * 2..MAX_SMOOTH_TICKS, the graph covers one part in that many of the way to it on each tick.
   */
  parameters?: {readonly [name: string]: {default: number; min: number; max: number; smooth?: number}};
  /** Names the host may give with a tick. */
  events?: readonly string[];
  states: {readonly [name: string]: GraphState};
  initial: string;
  /** Tried in this order; the first that holds starts. Each needs `when`, `afterTicks` or `atEnd`. */
  transitions?: readonly GraphTransition[];
};

/** A frozen, admitted graph. `document` has every default written out. */
export type PoseGraph = {
  readonly format: 'this.pose-graph/1';
  /** Identifies the admitted document; a state carries it. Guards against mix-ups, not against forgery. */
  readonly signature: string;
  readonly document: PoseGraphDocument;
};

export type GraphLevel = {
  readonly state: string;
  /** Tick at which this state began. */
  readonly since: number;
  /** Where clips that go round together are in their cycle, 0 to 1. Only with `sync`. */
  readonly phase?: number;
  /** The transition into this state while it runs: `from` is what it leaves, `frozen` the pose there was, held still. */
  readonly fade: null | {readonly ticks: number; readonly ease: 'linear' | 'smooth'} &
    ({readonly from: GraphLevel; readonly frozen?: undefined} | {readonly frozen: {readonly pose: Pose; readonly morphs: Morphs}; readonly from?: undefined});
};
/** Everything the graph remembers: plain JSON for the host to keep, for example next to a checkpoint. */
export type GraphStateValue = GraphLevel & {
  readonly graph: string;
  readonly tick: number;
  /** The smoothed parameters as they are at this tick. Only when the document has some. */
  readonly smoothed?: {readonly [name: string]: number};
};

export type GraphParameters = {readonly [name: string]: number};

/** Check a document once. Throws RangeError naming the path of the first refusal. */
export function admitPoseGraph(document: PoseGraphDocument): PoseGraph;
/** The state at tick 0. */
export function initialGraphState(graph: PoseGraph): GraphStateValue;
/** The state one tick later, with the parameters and the events of that tick. Unknown names are refused. */
export function advanceGraph(graph: PoseGraph, state: GraphStateValue, parameters?: GraphParameters, events?: readonly string[]): GraphStateValue;
/** The pose of a state at its own tick. Pure. With `previous`, rotations keep the nearer sign. A smoothed parameter is the one of the state. */
export function poseOf(graph: PoseGraph, state: GraphStateValue, parameters?: GraphParameters, options?: {previous?: Pose}): {
  pose: BlendedPose;
  morphs: {[name: string]: number};
  state: string;
  /** Ticks since the current state began. */
  elapsed: number;
  /** `from` is null when the fade starts from a pose held still. */
  transition?: {from: string | null; progress: number};
};
/**
 * The state at `tick` rebuilt from tick 0 and a journal of what the host gave: parameters hold until the
 * next entry that has some, events are of their tick alone.
 */
export function replayGraph(graph: PoseGraph, journal: readonly {tick: number; parameters?: GraphParameters; events?: readonly string[]}[], tick: number): GraphStateValue;
export function encodeGraphState(graph: PoseGraph, state: GraphStateValue): string;
/** Refuses a state of another graph, an unknown state name, or a fade that has already ended. */
export function decodeGraphState(graph: PoseGraph, text: string | object): GraphStateValue;

/** Sample one clip `elapsed` ticks after it began. */
export function samplePoseClip(rig: Rig, clip: PoseClip, elapsed: number): {pose: BlendedPose; morphs: {[name: string]: number}};
/**
 * Position and orientation of every bone in the frame of the rig; unposed bones take their rest values.
 * With a scale anywhere, each bone also has its own: the product of those above it, axis by axis, which is
 * exact while no bone turns under an uneven one.
 */
export function resolveRigPose(rig: Rig, pose: Pose): {[bone: string]: {rotation: [number, number, number, number]; position: [number, number, number]; scale?: [number, number, number]}};
/**
 * Carry a clip to a compatible rig. Rotations are copied; a position keeps its departure from rest,
 * multiplied by `scale` (default: ratio of the summed rest offsets of the bones involved).
 * Refused when a posed bone or one of its ancestors has no counterpart, another parent, or another rest orientation.
 */
export function retargetClip(clip: PoseClip, options: {
  from: Rig;
  to: Rig;
  /** Source bone → target bone. Default: bones of the same name. */
  map?: {readonly [bone: string]: string};
  scale?: number;
}): {clip: PoseClip; scale: number};
/**
 * Carry a clip to any rig that shows the same kind of figure: other axes in its bones, other bones between
 * the mapped ones, other proportions, another rest pose. Each mapped bone turns, in the frame of its rig, as
 * its counterpart turns away from rest. The topmost mapped bones move by the departure from rest, scaled.
 * Rigs with a scale at rest and clips with scales are refused.
 */
export function retargetMotion(clip: PoseClip, options: {
  from: Rig;
  to: Rig;
  /** Source bone → target bone. Default: bones of the same name. Every posed bone needs one. */
  map?: {readonly [bone: string]: string};
  /** Default: the ratio of the summed distances between mapped bones. */
  scale?: number;
  /** Default true: the limbs of the target first take the directions of the source's. False: the two rest poses show the same figure. */
  align?: boolean;
  /**
   * Source bones, at most MAX_MARKS, each the end of a two-bone limb in the target, whose place is kept: rest
   * place plus scaled departure. The limb is bent for it on every tick, and the clip gets a key on each.
   */
  marks?: readonly string[];
}): {
  clip: PoseClip;
  scale: number;
  /** Marks that were out of reach, with the distance left, in metres. */
  missed: {tick: number; mark: string; by: number}[];
};
