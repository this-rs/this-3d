import type {Pose} from './pose-blend.js';
import type {PoseClip} from './pose-graph.js';

/** The members of a Three `KeyframeTrack` that are read. */
export type AnimationTrackLike = {
  name: string;
  getValueSize(): number;
  createInterpolant(result?: Float64Array): {evaluate(time: number): ArrayLike<number>};
};
/** The members of a Three `AnimationClip` that are read. */
export type AnimationLike = {duration: number; tracks: readonly AnimationTrackLike[]};

/**
 * Resample a Three animation clip on integer ticks. Exact on every tick whatever the source
 * interpolation. Scale and morph tracks are not carried and are returned in `skipped`.
 * Throws RangeError when a looping clip does not last a whole number of ticks.
 */
export function poseClipFromAnimation(animation: AnimationLike, options?: {
  /** 1..1000, default 60. */
  ticksPerSecond?: number;
  loop?: boolean;
  /** Keep only tracks on these bones. */
  bones?: readonly string[];
}): {clip: PoseClip; skipped: string[]};

/** The members of a Three `Object3D` that are used. */
export type PoseTargetLike = {
  name: string;
  traverse(visit: (node: any) => void): void;
};

/** Bind named descendants once; fails before the first frame when one is missing or ambiguous. */
export function bindPose(root: PoseTargetLike, bones: readonly string[]): {
  /** Write local rotations and positions, then named morph weights on every mesh that has them. */
  apply(pose: Pose, morphs?: Readonly<Record<string, number>>): void;
  /** The current local pose of every bound bone. */
  read(): {[bone: string]: {rotation: [number, number, number, number]; position: [number, number, number]}};
};
