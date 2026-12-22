import type {QuaternionArray, Vec3Array} from './index.js';
import type {WorldRay, WorldRayHit, WorldCapsuleOverlap, WorldCapsuleSweep, WorldSphereOverlapResult, WorldSphereSweepHit} from './world.js';

/** The read-only part of a World that path queries use. */
export type NavigationWorld = {
  readonly tick: number;
  raycast(query: WorldRay): WorldRayHit | undefined;
  overlapCapsule(query: WorldCapsuleOverlap): WorldSphereOverlapResult;
  sweepCapsule(query: WorldCapsuleSweep): WorldSphereSweepHit | undefined;
  /** Needed only by queries told from a moving body (`frame`). */
  pose?(id: string): FramePose | undefined;
};
export type FramePose = {readonly position: Readonly<Vec3Array>; readonly rotation: Readonly<QuaternionArray>};
/**
 * The coordinates of an upright body that carries people: `to` tells a world point from it, `from` the
 * other way round; `turn` takes a horizontal direction [x, z] of the body to the world, `unturn` back.
 */
export function frameOf(pose?: FramePose): {
  to(point: Readonly<Vec3Array>): Vec3Array; from(point: Readonly<Vec3Array>): Vec3Array;
  turn(direction: readonly [number, number]): [number, number]; unturn(direction: readonly [number, number]): [number, number];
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
  links?: readonly {from: PathCell; to: PathCell; cost: number; toHeight: number; kind?: LinkKind}[];
  /** Inclusive rectangles of cells that cost `factor` (1 to 100) times more to enter, at most 32; the largest covering factor applies. */
  areas?: readonly {from: PathCell; to: PathCell; factor: number}[];
  /** A body that carries the grid: every coordinate of the query and of the route is told from it. */
  frame?: string;
};
/** What a walker does at a link: see {@link followPath}. */
export type LinkKind = 'jump' | 'door';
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
/** Pure steering along a route. Reads no world. `frame`: the pose, now, of the body the route is told from. */
export function steerAlong(path: readonly RouteWaypoint[], position: Readonly<Vec3Array>, options?: {target?: number; reach?: number; frame?: FramePose}): Steering;
/** A waypoint of either planner: a grid path or a navmesh route. */
export type RouteWaypoint = {readonly position: Readonly<Vec3Array>; readonly link?: number};

/**
 * How far a jump at full speed goes before the actor is back `rise` metres above the ground it left, tick
 * by tick as the engine integrates it. `ticks` is 0 when it never gets that high.
 */
export function jumpReach(jump: {speed: number; jumpSpeed: number; gravity?: number; rise?: number}): {ticks: number; distance: number; top: number};

export type Walker = {
  actor: string;
  /** The actor's own capsule. `halfHeight` is 0.2 for a World actor. */
  radius: number; halfHeight?: number;
  speed: number;
  /** Without it no `jump` is taken. */
  jumpSpeed?: number;
  gravity?: number;
  /** How near a waypoint counts as reached (default 0.08 m). */
  reach?: number;
  /** `grounded` of the actor's last receipt (default true). */
  grounded?: boolean;
  /** The links the route was planned with, in the same order. */
  links?: readonly {kind?: LinkKind}[];
  excludeBodyIds?: readonly string[];
  /** The body the route is told from. */
  frame?: string;
};
/** Plain data: keep it, send it, pass it back on the next call. */
export type WalkerState = {target?: number; link?: number; since?: number; from?: Vec3Array};
export type WalkerStep = {
  /**
   * `waiting`: a door is shut, by `blockedBy`. `cannot-jump`: the actor would not reach the landing.
   * `missed`: it is back on the ground, elsewhere. `host`: a link without a kind is the host's to perform.
   */
  status: 'walking' | 'crossing' | 'waiting' | 'host' | 'cannot-jump' | 'missed' | 'arrived';
  /** What the actor should intend this tick, [x, z]. */
  move: [number, number];
  /** Set on the one tick the actor has to jump. */
  jump?: true;
  link?: number;
  blockedBy?: string;
  offPath?: number;
  state: WalkerState;
};
/** One tick of an actor on a route, declared links included. Reads the world, changes nothing. */
export function followPath(world: NavigationWorld & {pose(id: string): FramePose | undefined}, route: readonly RouteWaypoint[], walker: Walker, state?: WalkerState): WalkerStep;
