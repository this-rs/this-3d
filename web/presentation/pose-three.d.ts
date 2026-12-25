import type {Pose} from './pose-blend.js';
import type {GraphParameters, GraphStateValue, PoseClip, PoseGraph, PoseGraphDocument, Rig, poseOf} from './pose-graph.js';

/** The members of a Three `KeyframeTrack` that are read. Every track has the last one, which Three's own types leave out. */
export type AnimationTrackLike = {
  name: string;
  getValueSize(): number;
  createInterpolant?(result?: Float64Array): {evaluate(time: number): ArrayLike<number>};
};
/** The members of a Three `AnimationClip` that are read. */
export type AnimationLike = {name?: string; duration: number; tracks: readonly AnimationTrackLike[]};

/** The members of a Three `Object3D` that are used. */
export type PoseTargetLike = {
  name: string;
  traverse(visit: (node: any) => void): void;
};

/**
 * Resample a Three animation clip on integer ticks. Exact on every tick whatever the source
 * interpolation: rotation, position and scale tracks, and with `root` the weights of morph targets.
 * Tracks that are not carried are returned in `skipped`.
 * Throws RangeError when a looping clip does not last a whole number of ticks and `ticks` is not given.
 */
export function poseClipFromAnimation(animation: AnimationLike, options?: {
  /** 1..1000, default 60. */
  ticksPerSecond?: number;
  loop?: boolean;
  /** Keep only tracks on these nodes. */
  bones?: readonly string[];
  /** The object the clip animates: its meshes know the names of their morph targets. */
  root?: PoseTargetLike;
  /** Play it in this many ticks, at another speed than its own. */
  ticks?: number;
  /** Name each weight `mesh.target`. Needed where two meshes weigh one name differently. */
  perMesh?: boolean;
}): {clip: PoseClip; skipped: string[]};

/**
 * The rig of the named bones as they stand now, with every node between them and `root`, parents first.
 * A node in between that has no name of its own is called `node:n`.
 */
export function rigFromObject(root: PoseTargetLike, bones: readonly string[]): Rig;

declare const prepared: unique symbol;
/** Another root that was found to be moved the same way, known to who prepared it alone. */
export type PreparedRoot = {readonly [prepared]: true};
/** Who moves an asset, and goes on with another one that moves the same way. */
export type Movable<Clips> = {
  /** What it takes to go on below another root. Refused when it does not move the same way; nothing is written there. */
  prepare(root: PoseTargetLike, animations: Clips): PreparedRoot;
  /** Goes on there, once it stands as what is left does. That is returned, prepared to go back to. */
  moveTo(root: PreparedRoot): PreparedRoot;
};

/** Bind named descendants once; fails before the first frame when one is missing or ambiguous. */
export function bindPose(root: PoseTargetLike, bones: readonly string[]): Movable<unknown> & {
  /** Write local values, then morph weights: `target` to every mesh that has it, `mesh.target` to one. */
  apply(pose: Pose, morphs?: Readonly<Record<string, number>>): void;
  /** The current local pose of every bound bone. A Three object always has a scale. */
  read(): {[bone: string]: {rotation: [number, number, number, number]; position: [number, number, number]; scale?: [number, number, number]}};
};

/** The states of a graph over the animations of an asset: a graph document without its rig and its clips. */
export type AssetGraph = Pick<PoseGraphDocument, 'parameters' | 'events' | 'states' | 'initial' | 'transitions'>;
export type AssetGraphClips = {readonly [animation: string]: {loop?: boolean; ticks?: number}};
export type GraphAnimator = Movable<readonly AnimationLike[]> & {
  /** To be advanced by the host with `advanceGraph`; its state is the host's to keep. */
  readonly graph: PoseGraph;
  /** Write the pose of a state to the asset, and return it. Nothing is written when a bone has left the asset. */
  sample(state: GraphStateValue, parameters?: GraphParameters, options?: {previous?: Pose}): ReturnType<typeof poseOf>;
  /** Put back what was there before the first `sample`. False when there was none. */
  stop(): boolean;
};
/**
 * Play the animations of a loaded asset through a pose graph. What a clip leaves alone rests, during that
 * clip, as it stands when this is called.
 */
export function createGraphAnimator(root: PoseTargetLike, animations: readonly AnimationLike[], options: AssetGraph & {
  /** The animations to use, by name. */
  clips: AssetGraphClips;
  /** Default 60. */
  ticksPerSecond?: number;
}): GraphAnimator;
