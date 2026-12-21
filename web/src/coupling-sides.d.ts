import type {CouplingLaw, CouplingSide} from './coupling-port.js';
import type {ShallowWaterOptions} from './shallow-water.js';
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
