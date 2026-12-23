import type {CheckpointMigrationMode, QuaternionArray, Vec3Array} from './index.js';
import type {NetworkCheckpoint, NetworkLaw, NetworkManifest, NetworkQuantity, NetworkReport, NetworkSide} from './coupling-network.js';
import type {LatticeCheckpoint, LatticeSpec, LatticeStep, LatticeVector, SpringLattice} from './spring-lattice.js';
import type {BornSolid, createWorld, Intent, TickReceipt, WorldTargetFamily} from './world.js';

type World = Awaited<ReturnType<typeof createWorld>>;

/** Momentum and angular momentum about the origin, three numbers each: what a lattice and a World pass each other. */
export const LATTICE_QUANTITIES: readonly Readonly<Required<NetworkQuantity>>[];

/** A node held to a point of a dynamic body, told from where the body is and as it is turned. */
export interface LatticeAttachment {
  node: number;
  body: string;
  point: LatticeVector;
}

/** What touches a lattice, and how. */
export interface LatticeContact {
  /** Metres: each node is a bead of this radius for what is in the World. Nothing is touched without it. */
  radius?: number;
  /** Of Coulomb, 0 to 100; none by default. */
  friction?: number;
  attach?: readonly LatticeAttachment[];
  /** Bodies, actors and terrain by default. */
  targets?: readonly WorldTargetFamily[];
  excludeBodyIds?: readonly string[];
}

/** What a lattice is given for one step of the World. */
export interface LatticeGiven extends Omit<LatticeStep, 'impulses'> {
  /** What is tied to what in this step, instead of what the configuration says. */
  attach?: readonly LatticeAttachment[];
}

/** A state of the lattice side: a checkpoint of the lattice, and where the zero it is told from stands. */
export type LatticeSideState = LatticeCheckpoint & {frame: Vec3Array};

export interface LatticeSide extends NetworkSide<LatticeSideState, unknown, LatticeGiven & {frame?: Vec3Array}, LatticeSideState> {
  from(state: LatticeSideState, frame?: Vec3Array): LatticeSideState;
  at(state: LatticeSideState): SpringLattice;
}
export function latticeSide(spec: LatticeSpec, options?: {id?: string; /** Of its ticks, how many a window of the network has. */ pace?: number}): LatticeSide;
export function worldSide(world: World, options?: {id?: string; /** How many fine ticks a step of the World has. */ pace?: number}): NetworkSide;
export function bodiesOnLattice(options?: LatticeContact): NetworkLaw;

/** A rigid body made of beads, ready to be given to `World.step` as a birth, but for its name. */
export interface RigidPiece {
  solid: BornSolid;
  position: Vec3Array;
  rotation: QuaternionArray;
  velocity: Vec3Array;
  spin: Vec3Array;
  /** J: the motion the beads had, and the motion of the solid. */
  energy: {was: number; is: number};
}
export function rigidPiece(beads: readonly {mass: number; position: LatticeVector; velocity: LatticeVector}[], options?: {radius?: number; after?: number; gravity?: LatticeVector}): RigidPiece;

export interface LatticeWorld {
  readonly manifest: NetworkManifest;
  readonly tick: number;
  /**
   * One step of the World with its lattices. `commands` and `options` are those of `World.step`. Whoever refuses, nobody
   * has moved.
   */
  step(commands?: Intent[], options?: Parameters<World['step']>[1], given?: Readonly<Record<string, LatticeGiven>>): {
    tick: number;
    receipt: TickReceipt;
    /** Of each lattice: the links that broke, in link order, and the momentum it gave the World. */
    lattices: Record<string, {broken: number[]; given: [number, number, number]}>;
  };
  /** A lattice as it stands, told from the zero of the World, to be read: not to be stepped. */
  lattice(id: string): SpringLattice;
  /** Three numbers a node, and which links are whole: not to be written to. */
  peek(id: string): {positions: readonly number[]; velocities: readonly number[]; intact: readonly boolean[]; gone: readonly number[]};
  /**
   * A piece that hangs by nothing any more, as a rigid body: give `nodes` to `retire` and `{body, like, ...spawn}` to
   * `spawns`, both in the next step.
   */
  piece(id: string, number: number): {nodes: number[]; energy: RigidPiece['energy']; spawn: Omit<RigidPiece, 'energy'> & {atTick: number}};
  report(): NetworkReport;
  /** With a checkpoint of the World at the same tick, all there is. */
  checkpoint(): NetworkCheckpoint;
  dispose(): void;
}

export function createLatticeWorld(world: World, config: {
  /** Ticks of the lattices in one step of the World, 1 to 64; 8 by default. */
  steps?: number;
  /** 1 to 15. Their `dt` is a sixtieth of a second over `steps`. */
  lattices: readonly ({id: string; spec: LatticeSpec} & LatticeContact)[];
}, options?: {checkpoint?: NetworkCheckpoint; checkpointMigration?: CheckpointMigrationMode}): LatticeWorld;
