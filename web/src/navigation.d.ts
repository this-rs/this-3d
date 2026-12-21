import type {Vec3Array} from './index.js';
import type {WorldRay, WorldRayHit, WorldCapsuleOverlap, WorldCapsuleSweep, WorldSphereOverlapResult, WorldSphereSweepHit} from './world.js';

/** The read-only part of a World that path queries use. */
export type NavigationWorld = {
  readonly tick: number;
  raycast(query: WorldRay): WorldRayHit | undefined;
  overlapCapsule(query: WorldCapsuleOverlap): WorldSphereOverlapResult;
  sweepCapsule(query: WorldCapsuleSweep): WorldSphereSweepHit | undefined;
};
export type PathCell = readonly [i: number, j: number];
export type PathQuery = {
  /** Cell [i,j] is centred at world x = origin[0] + i·cell, z = origin[1] + j·cell. At most 64 × 64. */
  grid: {origin: readonly [x: number, z: number]; cell: number; width: number; depth: number};
  /** Upright capsule: total height 2·(halfHeight + radius). */
  agent: {radius: number; halfHeight: number};
  start: PathCell;
  /** World height of the ground under the start cell, in metres. */
  startHeight: number;
  goal: PathCell;
  /** Largest rise between adjacent cells, metres. */
  maxStep: number;
  /** Largest fall between adjacent cells, metres (default maxStep). */
  maxDrop?: number;
  /** Steepest walkable ground, radians from horizontal (default π/4, at most 1.4). */
  maxSlope?: number;
  /** Probe margin in metres (default 0.02). */
  skin?: number;
  /** Cells expanded before giving up with `budget` (default width·depth, at most 4096). */
  maxExpanded?: number;
  /** Authored bodies ignored by every probe, such as the agent's own body. */
  excludeBodyIds?: readonly string[];
  /**
   * One-way connections the grid rules do not give (a ladder, a jump, a door), at most 32.
   * The arrival cell must be standable at `toHeight`; the crossing itself is not probed.
   */
  links?: readonly {from: PathCell; to: PathCell; cost: number; toHeight: number}[];
  /** Inclusive rectangles of cells that cost `factor` (1 to 100) times more to enter, at most 32; the largest covering factor applies. */
  areas?: readonly {from: PathCell; to: PathCell; factor: number}[];
};
export type PathWaypoint = {
  cell: [number, number];
  /** Ground point under the agent's feet. */
  position: Vec3Array;
  /** Index of the declared link this waypoint was reached through, when it was not reached on foot. */
  link?: number;
};
type PathCounts = {rays: number; overlaps: number; sweeps: number};
export type PathResult = PathCounts & {tick: number; expanded: number} & (
  {status: 'found'; cost: number; path: PathWaypoint[]} |
  {status: 'unreachable' | 'budget' | 'blocked-start' | 'unsupported-start'; cost: null; path: null}
);
export type PathValidation = PathCounts & {tick: number} & (
  {valid: true} |
  {valid: false; failedAt: number; reason: 'ground' | 'slope' | 'blocked' | 'step' | 'drop'}
);
/** Lowest-cost 4-connected route on the grid at the world's committed tick. Read-only. */
export function planPath(world: NavigationWorld, query: PathQuery): PathResult;
/** Re-probe a route now; `start` and `goal` of the query are taken from the path. Read-only. */
export function validatePath(world: NavigationWorld, query: Omit<PathQuery,'start'|'goal'> & Partial<Pick<PathQuery,'start'|'goal'>>, path: readonly PathWaypoint[]): PathValidation;

export type Steering = {
  /** Direction in the ground plane, [x, z], of length at most 1; [0, 0] when done or when a link must be performed. */
  move: [number, number];
  /** The waypoint being walked to: pass it back on the next call. */
  target: number;
  done: boolean;
  /** Distance in the ground plane to the stretch being walked, in metres. */
  offPath: number;
  /** Set when the next waypoint is reached through this declared link: the host performs it. */
  link?: number;
};
/** Pure steering along a route. Reads no world. */
export function steerAlong(path: readonly PathWaypoint[], position: Vec3Array, options?: {target?: number; reach?: number}): Steering;
