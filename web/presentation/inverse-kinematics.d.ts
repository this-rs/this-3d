/** `[x, y, z]` in one common space (called "world"). */
export type IkVec3 = readonly [number, number, number];
/** Unit quaternion `[x, y, z, w]`. */
export type IkQuat = readonly [number, number, number, number];

export const IDENTITY: IkQuat;
/** Largest accepted coordinate magnitude. */
export const COORDINATE_LIMIT: number;
/** Shortest accepted bone. */
export const MIN_BONE_LENGTH: number;
export const MAX_CHAIN_JOINTS: number;
export const MAX_CHAIN_ITERATIONS: number;

/** Rotate `v` by the unit quaternion `q`. */
export function rotate(q: IkQuat, v: IkVec3): [number, number, number];

/** New world rotation of a bone: `delta * animatedWorld`, renormalized. */
export function applyDelta(delta: IkQuat, animatedWorld: IkQuat): [number, number, number, number];

/**
 * Local rotation that gives a bone the world rotation `delta * animatedWorld`
 * under a parent whose world rotation is `parentWorld`. `animatedWorld` is the
 * bone's world rotation before any solver ran. For a parent the same solve also
 * moved, `parentWorld` is its new rotation (`applyDelta(parentDelta, parentAnimatedWorld)`):
 * apply deltas parent first.
 */
export function worldDeltaToLocal(parentWorld: IkQuat, animatedWorld: IkQuat, delta: IkQuat): [number, number, number, number];

export type TwoBoneIk = {
  /** Animated joint positions: shoulder or hip, elbow or knee, hand or foot. */
  root: IkVec3; mid: IkVec3; tip: IkVec3;
  /** Where the tip should go. */
  target: IkVec3;
  /** Direction the middle joint bends toward (for a pole point pass `point - root`). Default: keep the animated bend side. */
  pole?: IkVec3 | null;
  /** 0 keeps the animated pose, 1 (default) applies the solution. */
  weight?: number;
  /** Smallest bend of the middle joint in radians; 0 (default) is straight. */
  minBend?: number;
  /** Largest bend of the middle joint in radians; pi (default) is folded back. */
  maxBend?: number;
};
export type TwoBoneIkSolution = {
  /** Joint positions at the requested weight; bone lengths are those of the animated pose. */
  mid: [number, number, number]; tip: [number, number, number];
  /** World delta of the upper bone at the requested weight. */
  rootRotation: [number, number, number, number];
  /** World delta of the lower bone at the requested weight; it already contains the upper bone's delta. */
  midRotation: [number, number, number, number];
  /** Bend of the middle joint in the full-weight solution, in radians. */
  bend: number;
  /** Whether the full-weight tip meets the target. */
  reached: boolean;
  /** Distance between the full-weight tip and the target. */
  residual: number;
};
/** Solve a two-bone chain analytically. Throws a RangeError naming the refused input. */
export function solveTwoBoneIk(input: TwoBoneIk): TwoBoneIkSolution;

export type AimIk = {
  /** World position of the bone's origin and its animated world rotation. */
  position: IkVec3; rotation: IkQuat;
  target: IkVec3;
  /** Bone-local axis that must point at the target. Default `[0, 0, 1]`. */
  forward?: IkVec3;
  /** Bone-local axis kept upright; not parallel to `forward`. Default `[0, 1, 0]`. */
  up?: IkVec3;
  /** World direction the up axis leans toward after aiming. Default: no roll correction. */
  worldUp?: IkVec3 | null;
  /** Largest swing away from the animated direction, in radians. Default pi. */
  maxAngle?: number;
  /** 0 keeps the animated rotation, 1 (default) applies the solution. */
  weight?: number;
};
export type AimIkSolution = {
  /** New world rotation of the bone at the requested weight. */
  rotation: [number, number, number, number];
  /** World delta at the requested weight. */
  delta: [number, number, number, number];
  /** Angle in radians between the animated forward axis and the target. */
  angle: number;
  /** Whether `maxAngle` shortened the swing. */
  clamped: boolean;
  /** Whether the full-weight forward axis points at the target. */
  aimed: boolean;
};
/** Swing one bone so that its forward axis points at the target. */
export function solveAimIk(input: AimIk): AimIkSolution;

export type ChainIk = {
  /** Animated joint positions from the root to the tip (2 to 32). */
  joints: readonly IkVec3[];
  target: IkVec3;
  /** 0 keeps the animated pose, 1 (default) applies the solution. */
  weight?: number;
  /** Upper bound on FABRIK passes, 1 to 64. Default 16. */
  iterations?: number;
  /** Distance to the target under which the passes stop. Default 1e-4. */
  tolerance?: number;
};
export type ChainIkSolution = {
  /** Joint positions at the requested weight; the root never moves. */
  joints: [number, number, number][];
  /** World delta of each bone at the requested weight; each already contains its parent's delta. */
  rotations: [number, number, number, number][];
  /** Passes actually run. */
  iterations: number;
  /** Whether the full-weight tip is within `tolerance` of the target. */
  reached: boolean;
  residual: number;
};
/** Solve a chain with a bounded number of FABRIK passes. No pole, no joint limit. */
export function solveChainIk(input: ChainIk): ChainIkSolution;
