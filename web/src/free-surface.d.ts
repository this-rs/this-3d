import type {CheckpointMigrationMode} from './index.js';
import type {FilmShape} from './film.js';

export const FREE_SURFACE_FORMAT: 'this.free-surface/1';
export const MAX_FREE_CELLS: 1048576;
export const MAX_FREE_STEPS: 100000;
export type FreeSide = '-x' | '+x' | '-y' | '+y' | '-z' | '+z';
export const FREE_SIDES: readonly FreeSide[];
export type Fluid = {/** kg/m³. */ density: number; /** Pa·s. */ viscosity: number};
/** One number for each cell, `i + nx * (j + ny * k)`. */
export type FreeCells = readonly number[] | Float64Array;

export type FreeSurfaceSpec = {
  format: typeof FREE_SURFACE_FORMAT;
  /** Cells along each axis, 4 to 2048; at most 1 048 576 in all. Without `nz`, a slice one cell thick that nothing crosses. */
  nx: number; ny: number; nz?: number;
  /** Metres of the side of a cell: it is a cube. */
  cell: number;
  /** m/s², default [0, −9.81, 0]. Along an axis that comes round it pulls liquid and gas alike. */
  gravity?: readonly [number, number, number];
  liquid: Fluid;
  /** What is over it. Default: air. */
  gas?: Fluid;
  /** Surface tension, N/m. Water: 0.072. Default none. */
  tension?: number;
  /** Walls that hold nothing back: all of them, or those sides of the box. Default none. */
  slip?: boolean | readonly FreeSide[];
  /** Sides through which gas comes in and goes out, and liquid goes out. */
  open?: readonly FreeSide[];
  /** Axes that come round: what goes out at one end comes in at the other. */
  wrap?: readonly ('x' | 'y' | 'z')[];
  /**
   * Blocks of cells, from the first to before the last. `through`: with holes along one axis, anywhere on the grid, told in
   * metres in the two other directions, in their order: of a floor (`axis: 'y'`), x is x and y is z.
   */
  solids?: readonly {
    from: readonly [number, number, number]; to: readonly [number, number, number];
    through?: {axis: 'x' | 'y' | 'z'; openings: readonly FilmShape[]};
  }[];
  /** How much of each cell is liquid at first, 0 to 1. Default none. */
  fill?: number | FreeCells;
  /** m/s at first, through the face before each cell. They are made to lose no volume, what is light giving way. */
  flow?: {x?: FreeCells; y?: FreeCells; z?: FreeCells};
  /** What part of a cell may be crossed in one step, up to 0.5. Default 0.4. */
  courant?: number;
  /** What part of a cell may be made or lost in one step. The volume of the liquid is exact in any case. Default 1e-7. */
  tolerance?: number;
};
/** m³ for each face of a side: `j + ny * k` for x, `i + nx * k` for y, `i + nx * j` for z. */
export type WallVolumes = Partial<Record<FreeSide, FreeCells>>;
export type FreeLedger = {
  /** m³ now; since the start, let in through walls and gone out of open sides. */
  volume: number; entered: number; left: number;
  /** volume − (initial + entered − left): round-off only. */
  residual: number;
};
export type FreeReceipt = FreeLedger & {
  tick: number; time: number;
  /** Steps of its own; how many turns the pressure took in all, and what rubs. */
  steps: number; turns: number; rubs: number;
  /** m³ of liquid in this step, through walls and out of open sides; the latter also face by face. */
  came: number; gone: number; out: Partial<Record<FreeSide, Float64Array>>;
};
export type FreePiece = {
  /** m³; cells it is in; whether it is all smaller than half a cell. */
  volume: number; cells: number; fine: boolean;
  /** m and m/s, two numbers or three. */
  middle: number[]; speed: number[];
};
export type FreeSkin = {tick: number; positions: Float64Array; /** Out of the liquid. */ normals: Float64Array; indices: number[]};
export type FreeSurfaceCheckpoint = {
  format: typeof FREE_SURFACE_FORMAT; producer: string; stateCodec: string; surface: string;
  tick: number; time: number; pace: number; turn: number; came: number; gone: number; slack: number; initial: number;
  fraction: number[]; pressure: number[]; early: number[]; speed: number[][]; drawn: number[][];
};
export type FreeSurface = {
  readonly format: typeof FREE_SURFACE_FORMAT;
  /** Tells one free surface from another: a checkpoint goes back only to the same. */
  readonly signature: string;
  readonly nx: number; readonly ny: number; readonly nz: number; readonly cell: number;
  readonly tick: number; readonly time: number;
  /**
   * One atomic step, in as many of its own as it takes. `given`: m³ of liquid that walls let in (more than nothing) or drink
   * (less) during it, evenly. Where a face does not find what it is to drink the step is refused; with `nearby` it has it
   * from where it went, the nearest liquid. Throws, leaving all as it was, when it cannot.
   */
  advance(seconds: number, options?: {given?: WallVolumes; nearby?: boolean}): FreeReceipt;
  ledger(): FreeLedger;
  /** J: of all that moves, of how high it is (from the zero of places), and of its surface. */
  energy(): {moving: number; lifted: number; surface: number};
  /** What hangs together, the largest first: drops and what they came from, or bubbles and the air over all. */
  pieces(of?: 'liquid' | 'gas'): FreePiece[];
  /** How much of each cell is liquid. */
  fraction(): Float64Array;
  /** m/s through the face before each cell, half of its last step ahead of the rest. */
  speed(): {x: Float64Array; y: Float64Array; z?: Float64Array};
  /** Pa over the room, in the middle of each cell. */
  pressure(): Float64Array;
  /**
   * What stands against a side, face by face: how much of it is wet; Pa on that; and m³ that it can be asked for: the liquid
   * up to the first cell that is not full, shared where several walls reach the same.
   */
  wall(side: FreeSide): {wet: Float64Array; pressure: Float64Array; holds: Float64Array};
  /** The surface as triangles, in metres from the corner of the box; `closed`: with what it leans on, as a body. */
  surface(options?: {closed?: boolean}): FreeSkin;
  checkpoint(): FreeSurfaceCheckpoint;
  restore(checkpoint: FreeSurfaceCheckpoint, options?: {checkpointMigration?: CheckpointMigrationMode}): void;
  dispose(): void;
};
/** A liquid and the gas over it, neither of which can be squeezed, on cubic cells: waves that turn over, drops, jets, bubbles. */
export function createFreeSurface(spec: FreeSurfaceSpec, options?: {checkpoint?: FreeSurfaceCheckpoint; checkpointMigration?: CheckpointMigrationMode}): FreeSurface;
