import type {CheckpointMigrationMode} from './index.js';

export const LATTICE_FORMAT: 'this.spring-lattice/1';
export const MAX_NODES: 4096;
export const MAX_LINKS: 16384;
export const MAX_LATTICE_TICK: number;
export const LATTICE_LIMIT: number;

export type LatticeVector = readonly [number, number, number];

export interface LatticeNode {
  /** Kilograms, 1e-9 to 1e9. */
  mass: number;
  /** Metres. */
  position: LatticeVector;
  /** Metres per second; zero by default. Ignored for a pinned node. */
  velocity?: LatticeVector;
  /** A pinned node moves only when a step names it in `pins`. */
  pinned?: boolean;
}

export interface LatticeLink {
  a: number;
  b: number;
  /** N/m. */
  stiffness: number;
  /** Rest length in metres; the authored distance by default. */
  rest?: number;
  /** N·s/m along the link; zero by default. */
  damping?: number;
  /** The link breaks, for good, on the tick its stretch first exceeds this share of its rest length. */
  breakStrain?: number;
}

export interface LatticeSpec {
  format: typeof LATTICE_FORMAT;
  /** Seconds per tick, 1e-6 to 0.1. */
  dt: number;
  /** m/s²; none by default. */
  gravity?: LatticeVector;
  /** Velocity Verlet (default, second order) or symplectic Euler (first order). */
  integrator?: 'verlet' | 'euler';
  nodes: readonly LatticeNode[];
  links: readonly LatticeLink[];
}

export interface LatticeLedger {
  /** Work of the forces a step applied, in J. */
  external: number;
  /** Work of the pins that moved, in J. */
  pins: number;
  /** Energy the link dampers took, in J. */
  dissipated: number;
  /** Elastic energy the broken links held when they broke, in J. */
  released: number;
  /** Momentum the free nodes took from pins and from gravity, in kg·m/s. Applied forces are not in it. */
  impulse: [number, number, number];
}

export interface LatticeState {
  tick: number;
  positions: [number, number, number][];
  velocities: [number, number, number][];
  intact: boolean[];
  ledger: LatticeLedger;
}

export interface LatticeCheckpoint {
  format: typeof LATTICE_FORMAT;
  producer: string;
  stateCodec: string;
  /** Identity of the authored lattice the checkpoint belongs to. */
  lattice: string;
  tick: number;
  positions: number[];
  velocities: number[];
  intact: boolean[];
  ledger: LatticeLedger;
}

export interface LatticeStep {
  /** One constant force in newtons per free node, for this tick only. */
  forces?: readonly {node: number; force: LatticeVector}[];
  /** Where each named pinned node is at the end of this tick. */
  pins?: readonly {node: number; position: LatticeVector}[];
}

export interface SpringLattice {
  readonly tick: number;
  readonly signature: string;
  /** Advance one tick, or throw before anything changed. `broken` lists the links that broke, in link order. */
  step(input?: LatticeStep): {tick: number; broken: number[]};
  state(): LatticeState;
  energy(): {kinetic: number; elastic: number; potential: number};
  /** Momentum of the free nodes, and their angular momentum about the origin. */
  momentum(): {linear: [number, number, number]; angular: [number, number, number]};
  /** Force a pin supplies to hold its node, in newtons; zero for a free node. */
  reaction(node: number): [number, number, number];
  /** For each node, the piece it belongs to; pieces are numbered in order of their lowest node. */
  components(): number[];
  checkpoint(): LatticeCheckpoint;
  /** Put back a checkpoint of this same lattice, or refuse and change nothing. */
  restore(saved: LatticeCheckpoint, options?: {checkpointMigration?: CheckpointMigrationMode}): void;
  dispose(): void;
}

export function createSpringLattice(
  spec: LatticeSpec,
  options?: {checkpoint?: LatticeCheckpoint; checkpointMigration?: CheckpointMigrationMode},
): SpringLattice;

export interface LatticeBuilderCommon {
  dt: number;
  gravity?: LatticeVector;
  integrator?: 'verlet' | 'euler';
  /** Metres between neighbours. */
  spacing: number;
  /** Kilograms per node. */
  mass: number;
  /** N/m of each structural link. */
  stiffness: number;
  damping?: number;
  breakStrain?: number;
  /** Indices of the pinned nodes. */
  pinned?: readonly number[];
}

/** A straight rope of `segments` links: `segments + 1` nodes from `from` along `direction`. */
export function ropeLattice(options: LatticeBuilderCommon & {segments: number; from?: LatticeVector; direction?: LatticeVector}): LatticeSpec;

/** A rectangular sheet: node `column + row * columns`. `shear` (N/m) adds both diagonals of every square. */
export function sheetLattice(options: LatticeBuilderCommon & {
  columns: number;
  rows: number;
  origin?: LatticeVector;
  across?: LatticeVector;
  along?: LatticeVector;
  shear?: number;
}): LatticeSpec;
