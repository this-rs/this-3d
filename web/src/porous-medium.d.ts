import type {CheckpointMigrationMode} from './index.js';
import type {FilmShape} from './film.js';
import type {PorousClosure} from './porous-closures.js';
export type {PorousClosure} from './porous-closures.js';
export const MEDIUM_FORMAT: 'this.porous-medium/1';
export const MAX_MEDIUM_CELLS: 65536;
export const MAX_MEDIUM_STEPS: 20000;

export type MediumSpec = {
  format: typeof MEDIUM_FORMAT;
  /** The grid it is cut out of, on the plane: cells along x and y, and metres of each. At most 65 536 cells of its own in all. */
  nx: number; ny: number; dx: number; dy: number;
  /** Its outline on that grid, anywhere; by default all of it. */
  footprint?: FilmShape;
  /** Metres from the ground up, and in how many layers (1 to 256). */
  thickness: number; layers: number;
  /** The share of its volume that is pores that a liquid can fill and leave. */
  porosity: number;
  /** m²: one value, or one along each of x, y and z. */
  permeability: number | readonly [number, number, number];
  closure: PorousClosure;
  /** How it holds what leaves it, when that is more tightly than it drew it in. As it changes from one to the other, its saturation stays. */
  drying?: PorousClosure;
  /** Of the liquid: Pa·s, kg/m³ (1000 by default) and 1/Pa (4.6e-10, that of water). */
  viscosity: number; density?: number; compressibility?: number;
  /** m/s², along x, y and z of the body. None by default. */
  gravity?: readonly [number, number, number];
  /** At first: the share of the pores that is full, one value or one for each cell, column after column and from the ground up. */
  saturation?: number | readonly number[] | Float64Array;
  /** Whether what it holds at first is what was left in it, rather than what it drew in. Only with `drying`. */
  drained?: boolean;
  /** What a time step may misplace, over what it moves. Default 0.01. */
  tolerance?: number;
};
/** The three sides of it: what lies on it, what it lies on, and all around. */
export type MediumSide = 'top' | 'bottom' | 'rim';
type Each = number | readonly number[] | Float64Array;
/** What the faces of one side are under: one value for all, or one for each in the order of `faces()`, NaN where there is none. */
export type MediumCondition = {
  /** Pa over the room: of the liquid against it, … */
  pressure?: Each;
  /** … over this share of the face (all of it by default). */
  share?: Each;
  /** What is not wet lets out what stands above the pressure of the room. */
  open?: boolean;
  /** m/s: what the air takes from what is not wet, as long as the material brings it there. */
  drying?: Each;
  /** m³, in this step, instead of a pressure; below nothing, out. */
  given?: Each;
};
export type MediumConditions = Partial<Record<MediumSide, MediumCondition>>;
export type MediumFace = {
  /** The cell of the grid it is over, and which layer. */
  column: number; layer: number; area: number;
  /** For a rim: the cell beyond it (the same where one is covered in part, −1 where the grid ends), the way out and its middle, on the plane. */
  over?: number; out?: [number, number]; at?: [number, number];
};
export type MediumLedger = {
  /** m³: held, come in through its faces, gone into the air, and what its pores can hold. */
  held: number; received: number; dried: number; capacity: number;
  /** held − (at first + received − dried): round-off only. */
  residual: number;
};
export type MediumReceipt = MediumLedger & {
  tick: number; time: number;
  /** How many steps of its own it took. */
  steps: number;
  /** m³ in this step: through each side, and into the air. */
  came: Record<MediumSide, number>; air: number;
};
export type MediumProposal = {
  seconds: number; steps: number;
  /** m³ that would come in through each face, and go from each into the air. */
  taken: Record<MediumSide, Float64Array>; dried: Record<MediumSide, Float64Array>;
  /** Lets it: only while the body is still where it was proposed. */
  commit(): MediumReceipt;
};
export type MediumCheckpoint = {
  format: typeof MEDIUM_FORMAT; producer: string; stateCodec: string; medium: string;
  tick: number; time: number; pace: number; initial: number;
  received: Record<MediumSide | 'dried', number>;
  amount: number[]; where: number[]; under: number[];
};
export type PorousMedium = {
  readonly signature: string;
  readonly nx: number; readonly ny: number; readonly dx: number; readonly dy: number; readonly dz: number;
  readonly layers: number; readonly columns: number;
  readonly tick: number; readonly time: number;
  ground(): {cells: number[]; areas: number[]};
  faces(side: MediumSide): MediumFace[];
  /** What `seconds` under these conditions would do. Changes nothing until it is committed. */
  propose(seconds: number, conditions?: MediumConditions): MediumProposal;
  /** The same, done. Throws, leaving the body as it was, when it cannot be. */
  advance(seconds: number, conditions?: MediumConditions): MediumReceipt;
  saturation(): Float64Array;
  /** Pa over the room: below nothing, a suction; −Infinity where it is dry. */
  pressure(): Float64Array;
  ledger(): MediumLedger;
  checkpoint(): MediumCheckpoint;
  restore(checkpoint: MediumCheckpoint, options?: {checkpointMigration?: CheckpointMigrationMode}): void;
  dispose(): void;
};
/** A porous slab of any outline that liquid goes through in every direction: imbibition, gravity, drainage, drying and hysteresis (Richards's equation). */
export function createPorousMedium(spec: MediumSpec, options?: {checkpoint?: MediumCheckpoint; checkpointMigration?: CheckpointMigrationMode}): PorousMedium;
