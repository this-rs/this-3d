/** `[x, y, z]`. */
export type PoseVec3 = readonly [number, number, number];
/** Unit quaternion `[x, y, z, w]`; `q` and `-q` are the same rotation. */
export type PoseQuat = readonly [number, number, number, number];
/** A pose maps bone names to local values. A missing field is left to the other operand. */
export type Pose = {readonly [bone: string]: {rotation?: PoseQuat; position?: PoseVec3; scale?: PoseVec3}};
export type BlendedPose = {[bone: string]: {rotation?: [number, number, number, number]; position?: [number, number, number]; scale?: [number, number, number]}};
export type PoseLayer = {
  pose: Pose;
  /** 0..1, default 1. */
  weight?: number;
  /** Per-bone weights within 0..1; an unlisted bone is untouched. Omitted: every bone of the layer. */
  mask?: {readonly [bone: string]: number};
  /**
   * Makes the layer additive: each bone receives `reference⁻¹ ⊗ pose` scaled by the weight, applied in
   * its own frame (positions add `pose − reference`, scales their ratio). Must pose the same bones and
   * channels as `pose`.
   */
  reference?: Pose;
};

export const MAX_BONES: number;
export const MAX_LAYERS: number;
export const MAX_SAMPLES: number;
export const MAX_KEYS: number;
export const COORDINATE_LIMIT: number;

/** Shortest-arc interpolation of two unit quaternions, renormalized. */
export function slerpRotation(from: PoseQuat, to: PoseQuat, weight: number): [number, number, number, number];
/** Apply override layers in order over `base`. With `previous`, output rotations keep the nearer sign. */
export function blendPoses(base: Pose, layers?: readonly PoseLayer[], options?: {previous?: Pose}): BlendedPose;
/** Clamp `value` to the samples' range and blend the two neighbouring poses. */
export function blendSpace1D(samples: readonly {at: number; pose: Pose}[], value: number): {pose: BlendedPose; lower: number; upper: number; weight: number};

export type RootTrack = {
  /** Integer ticks starting at 0, strictly increasing; linear between keys. */
  keys: readonly {tick: number; position: PoseVec3}[];
  /** A looping track accumulates `last - first` on every cycle. Default false. */
  loop?: boolean;
};
export function sampleRootTrack(track: RootTrack, tick: number): {cycles: number; local: number; inClip: [number, number, number]; position: [number, number, number]};
/** Root displacement between two ticks; a value for the host to submit, nothing is moved. */
export function rootMotionDelta(track: RootTrack, fromTick: number, toTick: number): [number, number, number];
/** Copy of `pose` with the root bone held at the track's first key. */
export function withoutRootMotion(pose: Pose, rootBone: string, track: RootTrack): BlendedPose;
