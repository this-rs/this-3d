import type {CheckpointMigrationMode} from './index.js';
export const FILM_FORMAT: 'this.film/1';
export const MAX_FILM_CELLS: 65536;
export const MAX_FILM_STEPS: 20000;

/** Anywhere on the plane, whatever the grid: metres down it and across it. A polygon may turn either way. */
export type FilmShape = {x: number; y: number; radius: number} | {points: readonly (readonly [number, number])[]};
export type FilmSpec = {
  format: typeof FILM_FORMAT;
  /** Cells down the plane (4 to 1024) and across it (1 to 1024); at most 65 536 in all. */
  nx: number; ny: number;
  /** Metres down the plane and across it. */
  length: number; width: number;
  /** Radians, −π/2 to π/2. Above nothing: +x is downhill. */
  slope: number;
  /** m/s². Default 9.81. */
  gravity?: number;
  /** Kinematic viscosity, m²/s. */
  viscosity: number;
  /** At first, in metres across the plane: one value, or one for each cell, `x + nx * y`. Default none. */
  thickness?: number | readonly number[] | Float64Array;
  /** Surface tension over the density, in m³/s². Water: 7.3e-5. Default none. */
  tension?: number;
  /**
   * How the film ends where the ground is dry; needs a surface tension. It lies everywhere, at least as thick as
   * `precursor` (m): what is thicker ends at `angle` (rad, up to 1; 0 when it wets).
   */
  contact?: {angle?: number; precursor: number};
  /** Metres by which the film slips on the ground. Default none. */
  slip?: number;
  /** Height of the ground above the plane, in metres. */
  bed?: number | readonly number[] | Float64Array;
  /** m³/s through the uphill edge, the same all along it. */
  inflow?: number;
  /** Open stretch of the downhill edge, in metres across. Not only whole cells. */
  outlet?: {from: number; to: number};
  /** What the film runs into over their rims, and what it goes round. They do not overlap. */
  holes?: readonly FilmShape[]; islands?: readonly FilmShape[];
  /** What a time step may be wrong by, over the thickest of the film. Default 1e-3. */
  tolerance?: number;
};
export type FilmLedger = {
  /** m³ on the plane now. */
  volume: number;
  /** m³ since the film was made: through the uphill edge, through the opening, into the holes, and from others. */
  entered: number; left: number; fallen: number; exchanged: number;
  /** volume − (initial + entered − left − fallen + exchanged): round-off only. */
  residual: number;
};
export type FilmReceipt = FilmLedger & {
  tick: number; time: number;
  /** How many steps of its own it took. */
  steps: number;
  /** m³ during this step. */
  inflow: number; outflow: number; fall: number; exchange: number;
  /** The same outflow for each row of cells, and the same fall for each hole. */
  edge: Float64Array; holes: Float64Array;
};
export type FilmCheckpoint = {
  format: typeof FILM_FORMAT; producer: string; stateCodec: string; film: string;
  tick: number; time: number; pace: number;
  entered: number; left: number; exchanged: number; fallen: number; initial: number;
  thickness: number[];
};
export type Film = {
  /** Tells one film from another: a checkpoint goes back only to the same. */
  readonly signature: string;
  readonly nx: number; readonly ny: number; readonly dx: number; readonly dy: number;
  readonly tick: number; readonly time: number;
  /**
   * One atomic step of 1e-9 to 3600 s. `exchange` is what cells receive before the film moves, in m³, below nothing what
   * they give: one row at most for each. `inflow` (m³/s) is what comes in uphill in this step, instead of the authored one.
   * Throws, leaving the film as it was, when it cannot.
   */
  advance(seconds: number, options?: {exchange?: readonly {cell: number; volume: number}[]; inflow?: number}): FilmReceipt;
  ledger(): FilmLedger;
  /** Metres, for each cell: the mean over what is left of it. */
  thickness(): Float64Array;
  /** m² of each cell that the film can lie on. */
  room(): Float64Array;
  /** 1 for each cell that the film has reached: a front is spread over a few, and has reached one that is half full. */
  wet(): Uint8Array;
  /** The top of the film at cell centres, as triangles in the plane's frame: x down it, y away from it, z across. */
  surface(): {tick: number; positions: Float64Array; indices: number[]};
  checkpoint(): FilmCheckpoint;
  restore(checkpoint: FilmCheckpoint, options?: {checkpointMigration?: CheckpointMigrationMode}): void;
  dispose(): void;
};
/** A viscous film on a tilted plane, in the lubrication limit, to second order: gravity, surface tension, contact angle, holes and islands. */
export function createFilm(spec: FilmSpec, options?: {checkpoint?: FilmCheckpoint; checkpointMigration?: CheckpointMigrationMode}): Film;
