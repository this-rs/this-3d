import type {AnimationClip, Object3D} from 'three';
import type {AssetGraph, AssetGraphClips, GraphAnimator, PreparedRoot} from '../presentation/pose-three.js';
export type AssetAnimationSample = {name: string; time: number; active: boolean; finished: boolean; transition?: {from: string; progress: number}};
export type AssetAnimator = {
  /** Schedule a new clip in world ticks. No animation applies before atTick. */
  play(name: string, options: {atTick: number; speed?: number; loop?: boolean}): void;
  /** Blend a playing clip into another over 1–3600 ticks. Only the latest pair is retained for scrubbing.
   * Sample at or after the fade end before scheduling the next non-overlapping transition. */
  crossfade(name: string, options: {atTick: number; fadeTicks: number; speed?: number; loop?: boolean}): void;
  sample(tick: number): AssetAnimationSample | undefined;
  /** Stop and restore prior visual values when still attached. */
  stop(): boolean;
  /** What it takes to play the same clips below another root: refused when a clip does not put the same nodes in the same places. */
  prepare(root: Object3D, clips: AnimationClip[]): PreparedRoot;
  /** Goes on there at the same moment of the same clips, once it stands as what is left does: that is returned, to go back to. */
  moveTo(root: PreparedRoot): PreparedRoot;
};
/** Bind approved clips to descendants of a dedicated visual root. */
export function createAssetAnimator(root: Object3D, clips: AnimationClip[], options: {
  approvedNames: string[];
  ticksPerSecond?: number;
  graph?: undefined;
}): AssetAnimator;

/**
 * The same clips, approved and checked the same way, played by a pose graph: interruptible fades,
 * conditions, events, gaits in phase, and a state that the host keeps. `clips` says which ones loop.
 */
export function createAssetAnimator(root: Object3D, clips: AnimationClip[], options: {
  approvedNames: string[];
  ticksPerSecond?: number;
  graph: AssetGraph & {clips?: AssetGraphClips};
}): GraphAnimator;

/** Apply named static POSITION weights in [0,1] to one visual subtree; physics is not updated. */
export function setAssetMorphWeights(root: Object3D, weights: Readonly<Record<string, number>>): void;
