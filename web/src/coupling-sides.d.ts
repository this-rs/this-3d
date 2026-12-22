import type {CouplingLaw, CouplingSide} from './coupling-port.js';
import type {PorousCheckpoint, PorousCouponSpec, PorousLedger, PorousState} from './porous-coupon.js';
import type {ShallowWaterOptions} from './shallow-water.js';
import type {ThinFilmCheckpoint, ThinFilmOptions} from './thin-film.js';
import type {LatticeCheckpoint, LatticeLedger, LatticeSpec} from './spring-lattice.js';

export interface LatticeSideView {
  nodes: number;
  mass: Float64Array;
  pinned: Uint8Array;
  /** Coordinate and velocity of each node along the side's axis. */
  position: Float64Array;
  velocity: Float64Array;
}

export interface LatticeSideMeasure {
  momentum: {linear: [number, number, number]; angular: [number, number, number]};
  energy: {kinetic: number; elastic: number; potential: number};
  ledger: LatticeLedger;
  /** Number of intact links and of connected pieces. */
  intact: number;
  pieces: number;
}

export type SpringLatticeSide = CouplingSide<LatticeCheckpoint, LatticeSideView, {maxStrain?: number}, LatticeCheckpoint> & {
  amount(state: LatticeCheckpoint): number;
  supplied(state: LatticeCheckpoint): number;
  measure(state: LatticeCheckpoint): LatticeSideMeasure;
};

/** A spring lattice exchanging momentum along one axis (0, 1 or 2; x by default). Its period is the lattice `dt`. */
export function springLatticeSide(spec: LatticeSpec, options?: {id?: string; axis?: 0 | 1 | 2}): SpringLatticeSide;

export interface WaterSideState {
  time: number;
  depth: Float64Array;
  discharge: Float64Array;
}

export interface WaterSideView {
  cells: number;
  cellWidth: number;
  periodic: boolean;
  depth: Float64Array;
  /** Metres per second, and kilograms for the one-metre width, per cell. */
  velocity: Float64Array;
  mass: Float64Array;
}

export interface WaterSideMeasure {
  /** m³, kg·m/s and J for the one-metre width. */
  volume: number;
  momentum: number;
  kinetic: number;
  potential: number;
}

export type ShallowWaterSide = CouplingSide<WaterSideState, WaterSideView, {maxImpulse?: number}, {time: number; depth: number[]; discharge: number[]}> & {
  measure(state: WaterSideState): WaterSideMeasure;
};

/**
 * A shallow-water reach exchanging streamwise momentum. It gives an account (`amount`, `supplied`) only when
 * both ends wrap over a level bed; elsewhere the walls and the bed exchange momentum the reach does not count.
 */
export function shallowWaterSide(
  water: Omit<ShallowWaterOptions, 'snapshot' | 'checkpointMigration' | 'bedMotion'>,
  options: {id?: string; period: number; density?: number},
): ShallowWaterSide;

/** Linear drag between each free lattice node (first side) and the water cell it sits in (second side). */
export function nodeCellDrag(options: {
  /** kg/s, one for all nodes or one per node. */
  coefficient: number | readonly number[];
  /** `explicit` (default): `c (u − v) dt`. `relaxed`: the exact two-body exchange over `dt`. */
  scheme?: 'explicit' | 'relaxed';
  /** Coordinate of the left edge of cell 0 along the lattice axis; 0 by default. */
  origin?: number;
}): CouplingLaw<LatticeSideView, WaterSideView>;

export interface FilmSideView {
  nx: number;
  ny: number;
  dx: number;
  dy: number;
  /** m² of one cell, and seconds of one film step. */
  cellArea: number;
  period: number;
  /** Metres, row-major `x + nx * y`. */
  thickness: Float64Array;
}

export interface FilmSideMeasure {
  /** m³: on the plane now and at the start, through the edges, exchanged through the port; and the film's own round-off. */
  volume: number;
  initial: number;
  entered: number;
  left: number;
  exchanged: number;
  residual: number;
}

export type ThinFilmSide = CouplingSide<ThinFilmCheckpoint, FilmSideView, Record<string, never>, Omit<ThinFilmCheckpoint, 'thickness'> & {thickness: number[]}> & {
  amount(state: ThinFilmCheckpoint): number;
  supplied(state: ThinFilmCheckpoint): number;
  measure(state: ThinFilmCheckpoint): FilmSideMeasure;
};

/** A thin film exchanging volume, cell by cell. What crosses its own edges is what it took from outside the port. */
export function thinFilmSide(film: Omit<ThinFilmOptions, 'snapshot'>, options: {id?: string; period: number}): ThinFilmSide;

export interface CouponSideView {
  columns: number;
  /** Film cell under each column. */
  cells: Int32Array;
  period: number;
  /** m³ each column would take over one of its own periods from a face kept wet. */
  demand: Float64Array;
}

export type PorousCouponSide = CouplingSide<PorousCheckpoint, CouponSideView, Record<string, never>, PorousCheckpoint> & {
  amount(state: PorousCheckpoint): number;
  supplied(state: PorousCheckpoint): number;
  measure(state: PorousCheckpoint): PorousLedger & PorousState;
};

/** A porous coupon exchanging volume: column `i` lies on film cell `cells[i]`, one column a cell. */
export function porousCouponSide(spec: PorousCouponSpec, options: {id?: string; period: number; cells: readonly number[]}): PorousCouponSide;

/**
 * Capillary uptake between a film (first side) and a coupon lying on it (second side): each column takes what
 * it asks for, or what the film holds over its cell if that is less. A film thinner than `wetting` (1e-9 m by
 * default) wets nothing.
 */
export function capillaryUptake(options?: {wetting?: number}): CouplingLaw<FilmSideView, CouponSideView>;

/**
 * The film cells a rectangle of the plane covers and the area of each that it covers; the rectangle need not sit
 * on cell boundaries. `x` and `y` are `[from, to]` in metres along and across the plane.
 */
export function couponFootprint(
  grid: {nx: number; ny: number; dx: number; dy: number},
  rectangle: {x: readonly [number, number]; y: readonly [number, number]},
): {cells: number[]; areas: number[]};
