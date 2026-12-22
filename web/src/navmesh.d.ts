import type {Vec3Array} from './index.js';
import type {NavigationWorld, RouteWaypoint} from './navigation.js';
import type {WorldDocument} from './world.js';

export const NAVMESH_FORMAT: 'this.navmesh/1';
export type NavmeshOptions = {
  /** An upright cylinder: this radius all the way up, 2·(halfHeight + radius) tall. */
  agent: {radius: number; halfHeight: number};
  /** Largest step up or down, metres. What rises no more than that is walked over. */
  maxStep: number;
  /** Steepest walkable ground, radians from horizontal (default π/4, at most 1.4). */
  maxSlope?: number;
  /** Where the bodies are now. Without it, where the document puts them. */
  world?: {readonly tick: number; pose(id: string): {position: Vec3Array; rotation: [number, number, number, number]} | undefined};
  /** Moving bodies that belong to the surface, as ground or as obstacles. Fixed ones always do. */
  include?: readonly string[];
  /** An upright body that carries the surface: it alone and what `include` names, told from it. */
  frame?: string;
  /** Ground at height 0 between [x0, z0] and [x1, z1], for a world whose floor is not a body. */
  ground?: readonly [x0: number, z0: number, x1: number, z1: number];
};
/** A convex piece of ground: its outline [x, z] and its plane y = a·x + b·z + c. */
export type NavmeshCell = {ring: [number, number][]; a: number; b: number; c: number; face: number; body: string};
/** Where two cells meet and one can pass. */
export type NavmeshPortal = {a: number; b: number; left: [number, number]; right: [number, number]};
/** Plain data: it can be kept, sent and searched as long as what it was built from has not moved. */
export type Navmesh = {
  format: 'this.navmesh/1';
  tick: number;
  frame?: string;
  agent: {radius: number; halfHeight: number};
  maxStep: number;
  maxSlope: number;
  cells: NavmeshCell[];
  portals: NavmeshPortal[];
  /** The only places where a shortest route can bend. */
  corners: {at: [number, number]; cells: number[]}[];
  /** For each cell, its portals. */
  gates: number[][];
};
/** The walkable surface of a world document. Reads nothing but the document and, with `world`, poses. */
export function buildNavmesh(document: WorldDocument, options: NavmeshOptions): Navmesh;

export type NavmeshPlace = {position: Vec3Array; distance: number; cells: number[]};
/** The place of the surface nearest to a point in plan, within `reach` metres (default the agent's radius) and a step of its height. */
export function nearestOnNavmesh(mesh: Navmesh, point: Readonly<Vec3Array>, reach?: number): NavmeshPlace | undefined;

export type NavmeshQuery = {
  start: Readonly<Vec3Array>;
  goal: Readonly<Vec3Array>;
  /** Passages the surface does not give, one way, at most 32. `cost` is in metres of walking. */
  links?: readonly {from: Readonly<Vec3Array>; to: Readonly<Vec3Array>; cost: number}[];
  /** How far an end may be from the surface (default the agent's radius). */
  snap?: number;
  /** Bends looked at before giving up with `budget` (default 10 000). */
  maxExpanded?: number;
};
export type NavmeshRoute = {
  tick: number; expanded: number; entered: number;
} & ({
  status: 'found';
  /** Metres walked, in plan, links left out. */
  length: number;
  /** The same with the cost of the links. */
  cost: number;
  /** Where it starts, bends and ends. */
  path: (RouteWaypoint & {position: Vec3Array})[];
  /** Everything it crosses, with the ground there: twice the same place at the edge of a step. */
  trace: {position: Vec3Array; cell: number; link?: number}[];
} | {
  status: 'unreachable' | 'budget' | 'off-mesh-start' | 'off-mesh-goal';
  length: null; cost: null; path: null; trace: null;
});
/** The shortest route on the surface. */
export function findPath(mesh: Navmesh, query: NavmeshQuery): NavmeshRoute;

export type RouteValidation = {tick: number; rays: number; overlaps: number; sweeps: number} & (
  {valid: true} |
  /** `failedAt` is an index in `trace`. */
  {valid: false; failedAt: number; reason: 'ground' | 'blocked'}
);
/** Whether a route can be walked in the world as it is now. `from`: the first index of `trace` still ahead. Read-only. */
export function validateRoute(world: NavigationWorld, mesh: Navmesh, route: Pick<NavmeshRoute, 'trace'>, options?: {excludeBodyIds?: readonly string[]; from?: number}): RouteValidation;
