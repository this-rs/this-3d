import type {CheckpointMigrationMode} from './index.js';

export const LATTICE_FORMAT: 'this.spring-lattice/1';
export const MAX_NODES: 4096;
export const MAX_LINKS: 16384;
export const MAX_BENDS: 16384;
export const MAX_FACES: 8192;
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
  /**
   * With a toughness, in J, it weakens from there instead, its tension falling in a straight line until it has taken
   * that much energy, elastic part included; a link that was let go halfway keeps the stiffness it has left.
   */
  toughness?: number;
}

/**
 * What keeps three nodes in line, or at an angle: the energy is ½ stiffness (q − rest)², where q = 2 sin(θ/2) and θ is
 * the angle that the way from a to b and the way from b to c make. It goes with the links it lies along.
 */
export interface LatticeBend {
  a: number;
  /** The node in the middle. */
  b: number;
  c: number;
  /** J (N·m per radian, for a small angle). */
  stiffness: number;
  /** The chord at rest, 0 to 2: straight by default. */
  rest?: number;
  /** J·s. */
  damping?: number;
  /** Forced further than this from its rest, it keeps what is beyond as a fold. */
  yield?: number;
}

export interface LatticeAir {
  /** kg/m³. */
  density: number;
  /** On a face, along its normal: ½ density pressure area (speed across)²; 1.2 by default, that of a plate. */
  pressure?: number;
  /** Along the face, the same way; none by default. */
  friction?: number;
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
  bends?: readonly LatticeBend[];
  /** What the air pushes on: triangles of nodes. One is no more once a link along it has broken. */
  faces?: readonly (readonly [number, number, number])[];
  air?: LatticeAir;
  /** Nodes that no link joins keep off each other, as beads of this radius, and rub. */
  contact?: {radius: number; friction?: number};
}

export interface LatticeLedger {
  /** Work of the forces a step applied, in J. */
  external: number;
  /** Work of the pins that moved, in J. */
  pins: number;
  /** Work of the air, in J. */
  wind: number;
  /** Energy the dampers took, in J. */
  dissipated: number;
  /** Energy that links took to weaken and to break, and that the bends along them held then, in J. */
  released: number;
  /** Energy that folds took, in J. */
  folded: number;
  /** Motion lost where nodes touched each other, in J. */
  collided: number;
  /** Energy that left with the pieces that did, in J. */
  handed: number;
  /** What heights are worth more since the zero of places has moved, in J. */
  reframed: number;
  /** What the scheme itself made or lost, in J: it goes as the square of the step. */
  scheme: number;
  /** Momentum the free nodes took from pins, weight, air, and from pinned nodes they touched, in kg·m/s. */
  impulse: [number, number, number];
  /** Momentum that `forces` gave. That of `impulses` is what the caller knows he gave. */
  forced: [number, number, number];
  /** Momentum that left with the pieces that did. */
  taken: [number, number, number];
}

export interface LatticeState {
  tick: number;
  positions: [number, number, number][];
  velocities: [number, number, number][];
  intact: boolean[];
  /** The nodes that have left, the lowest first. */
  gone: number[];
  /** How far each link has been stretched since it began to weaken, in m; when some link can. */
  worn?: number[];
  /** The chord at which each bend is at rest; when there are bends. */
  sets?: number[];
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
  gone?: number[];
  worn?: number[];
  sets?: number[];
  /** What each node was given in the middle of the last tick, when something was. */
  held?: number[];
  ledger: LatticeLedger;
}

export interface LatticeStep {
  /** One constant force in newtons per free node, for this tick only. */
  forces?: readonly {node: number; force: LatticeVector}[];
  /** Momentum given to a free node in the middle of the tick, before it moves, in kg·m/s. */
  impulses?: readonly {node: number; impulse: LatticeVector}[];
  /** Where each named pinned node is at the end of this tick. */
  pins?: readonly {node: number; position: LatticeVector}[];
  /** How the air goes, in m/s: everywhere, or three numbers for each face. Still by default. */
  wind?: readonly number[];
  /** Nodes that leave at the start of the tick, by whole pieces. */
  retire?: readonly number[];
}

export interface SpringLattice {
  readonly tick: number;
  readonly signature: string;
  /** Advance one tick, or throw before anything changed. `broken` lists the links that broke, in link order. */
  step(input?: LatticeStep): {tick: number; broken: number[]};
  /** The velocities at which the nodes are about to set out in a tick with this input, before any `impulses`; changes nothing. */
  ahead(input?: Omit<LatticeStep, 'retire'>): Float64Array;
  state(): LatticeState;
  energy(): {kinetic: number; elastic: number; potential: number};
  /** Momentum of the free nodes, and their angular momentum about the origin. */
  momentum(): {linear: [number, number, number]; angular: [number, number, number]};
  /** What is there now, plus what went, less what came, in J: it changes by rounding only. */
  account(): number;
  /** Force a pin supplies to hold its node, in newtons, in this wind; zero for a free node. */
  reaction(node: number, options?: {wind?: readonly number[]}): [number, number, number];
  /** For each node, the piece it belongs to; pieces are numbered in order of their lowest node, and a node that has left is −1. */
  components(): number[];
  checkpoint(): LatticeCheckpoint;
  /** Put back a checkpoint of this same lattice, or refuse and change nothing. */
  restore(saved: LatticeCheckpoint, options?: {checkpointMigration?: CheckpointMigrationMode}): void;
  /** Tell every place from another zero, which is at `by`. */
  rebase(by: LatticeVector): void;
  dispose(): void;
}

export function createSpringLattice(
  spec: LatticeSpec,
  options?: {checkpoint?: LatticeCheckpoint; checkpointMigration?: CheckpointMigrationMode},
): SpringLattice;

/** The longest step at which a lattice is stable about its rest, counted from above: `2/ω`, less for its dampers. Infinite for one without a spring. */
export function stableStep(spec: LatticeSpec): number;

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
  /** Of each link, in J. */
  toughness?: number;
  /** How stiff it is to bend: N·m² for a rope (Young's modulus times second moment of area), N·m for a sheet (that, a metre wide). */
  bend?: number;
  contact?: {radius: number; friction?: number};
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
  /** Two faces for each square, for the wind to push on. */
  air?: LatticeAir;
}): LatticeSpec;

/** Two triangles for each square of a sheet: those it has with `air`. Without, they can be drawn all the same. */
export function sheetFaces(columns: number, rows: number): [number, number, number][];

/**
 * A sheet of a material: Young's modulus in Pa, thickness in m, density in kg/m³. It stretches, narrows (by a third, as
 * every net of springs does), bends and weighs as that material would.
 */
export function clothLattice(options: Omit<LatticeBuilderCommon, 'mass' | 'stiffness' | 'bend'> & {
  young: number;
  thickness: number;
  density: number;
  columns: number;
  rows: number;
  origin?: LatticeVector;
  across?: LatticeVector;
  along?: LatticeVector;
  air?: LatticeAir;
}): LatticeSpec;
