import type {AnimationClip, Object3D} from 'three';
export type AssetAnimationSample = {name: string; time: number; active: boolean; finished: boolean};
/** Bind approved clips to descendants of a dedicated visual root. */
export function createAssetAnimator(root: Object3D, clips: AnimationClip[], options: {
  approvedNames: string[];
  ticksPerSecond?: number;
}): {
  /** Schedule a new clip in world ticks. No animation applies before atTick. */
  play(name: string, options: {atTick: number; speed?: number; loop?: boolean}): void;
  sample(tick: number): AssetAnimationSample | undefined;
  /** Stop and restore prior visual values when still attached. */
  stop(): boolean;
};
