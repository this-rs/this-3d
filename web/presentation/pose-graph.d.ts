import type {BlendedPose, Pose, PoseQuat, PoseVec3} from './pose-blend.js';

export const GRAPH_FORMAT: 'this.pose-graph/1';
export const MAX_CLIPS: number;
export const MAX_CLIP_KEYS: number;
export const MAX_CLIP_TICKS: number;
export const MAX_MORPHS: number;
export const MAX_PARAMETERS: number;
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
    /** Local values when a pose says nothing. Default: no rotation, no offset. */
    rest?: {rotation?: PoseQuat; position?: PoseVec3};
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
   * channels. Rotations take the shortest arc between keys, positions and morphs are linear.
   */
  keys: readonly {tick: number; pose: Pose; morphs?: Morphs}[];
};

export type GraphState =
  | {clip: string}
  /** One axis: the two neighbouring samples are blended; the value is clamped to their range. */
  | {blend: {parameter: string; samples: readonly {at: number; clip: string}[]}}
  /** Two axes on a grid: `clips[j][i]` sits at `(xs[i], ys[j])`; blended along x, then along y. */
  | {grid: {parameters: readonly [string, string]; xs: readonly number[]; ys: readonly number[]; clips: readonly (readonly string[])[]}};

export type GraphTransition = {
  from: string;
  to: string;
  /** Fade length in ticks, 0..MAX_FADE_TICKS; 0 is a cut. */
  ticks: number;
  /** Default linear. */
  ease?: 'linear' | 'smooth';
  /** All must hold. Bounds are strict. */
  when?: readonly ({parameter: string; above: number} | {parameter: string; below: number})[];
  /** The state has lasted at least this many ticks. */
  afterTicks?: number;
  /** The state's clip (one clip, not looping) has reached its last tick. */
  atEnd?: true;
};

export type PoseGraphDocument = {
  format: 'this.pose-graph/1';
  rig: Rig;
  clips: {readonly [name: string]: PoseClip};
  /** Host inputs. A value outside `min..max` is clamped; a missing one takes `default`. */
  parameters?: {readonly [name: string]: {default: number; min: number; max: number}};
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
  /** The transition into this state while it runs; `from` is what it leaves. */
  readonly fade: null | {readonly ticks: number; readonly ease: 'linear' | 'smooth'; readonly from: GraphLevel};
};
/** Everything the graph remembers: plain JSON for the host to keep, for example next to a checkpoint. */
export type GraphStateValue = GraphLevel & {readonly graph: string; readonly tick: number};

export type GraphParameters = {readonly [name: string]: number};

/** Check a document once. Throws RangeError naming the path of the first refusal. */
export function admitPoseGraph(document: PoseGraphDocument): PoseGraph;
/** The state at tick 0. */
export function initialGraphState(graph: PoseGraph): GraphStateValue;
/** The state one tick later, with the parameters of that tick. Unknown parameters are refused. */
export function advanceGraph(graph: PoseGraph, state: GraphStateValue, parameters?: GraphParameters): GraphStateValue;
/** The pose of a state at its own tick. Pure. With `previous`, rotations keep the nearer sign. */
export function poseOf(graph: PoseGraph, state: GraphStateValue, parameters?: GraphParameters, options?: {previous?: Pose}): {
  pose: BlendedPose;
  morphs: {[name: string]: number};
  state: string;
  /** Ticks since the current state began. */
  elapsed: number;
  transition?: {from: string; progress: number};
};
/** The state at `tick` rebuilt from tick 0 and a journal of parameter changes, each held until the next. */
export function replayGraph(graph: PoseGraph, journal: readonly {tick: number; parameters: GraphParameters}[], tick: number): GraphStateValue;
export function encodeGraphState(graph: PoseGraph, state: GraphStateValue): string;
/** Refuses a state of another graph, an unknown state name, or a fade that has already ended. */
export function decodeGraphState(graph: PoseGraph, text: string | object): GraphStateValue;

/** Sample one clip `elapsed` ticks after it began. */
export function samplePoseClip(rig: Rig, clip: PoseClip, elapsed: number): {pose: BlendedPose; morphs: {[name: string]: number}};
/** Position and orientation of every bone in the frame of the rig; unposed bones take their rest values. */
export function resolveRigPose(rig: Rig, pose: Pose): {[bone: string]: {rotation: [number, number, number, number]; position: [number, number, number]}};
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
