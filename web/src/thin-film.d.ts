export const THIN_FILM_FORMAT: 'this-3d.thin-film/1';

export type ThinFilmOptions = {
  /** Cells along the plane (4 to 512) and across it (1 to 512); at most 65 536 in all. */
  nx: number; ny: number;
  /** Metres along the plane and across it. */
  length: number; width: number;
  /** Radians, -π/2 to π/2. Positive: +x is downhill. */
  slope: number;
  /** m/s², 0 to 100. Default 9.81. */
  gravity?: number;
  /** Kinematic viscosity in m²/s. */
  viscosity: number;
  /** Initial thickness normal to the plane, in metres: one value, or one per cell, row-major `x + nx * y`. */
  thickness?: number | ArrayLike<number>;
  /** m³/s entering uniformly through the uphill edge x = 0. Needs a positive slope. */
  inflow?: number;
  /** Open stretch of the downhill edge x = length, in metres across. Whole cells only; needs a positive slope. */
  outlet?: {from: number; to: number};
  snapshot?: ThinFilmCheckpoint;
};
export type ThinFilmLedger = {
  /** m³ on the plane now. */
  volume: number;
  /** m³ that came in and went out since the film was created. */
  entered: number; left: number;
  /** volume − (initial + entered − left): round-off only. */
  residual: number;
};
export type ThinFilmReceipt = ThinFilmLedger & {
  tick: number; time: number; substeps: number;
  /** m³ through the uphill edge and through the opening during this step. */
  inflow: number; outflow: number;
};
export type ThinFilmCheckpoint = {
  format: typeof THIN_FILM_FORMAT; config: string; tick: number; time: number;
  entered: number; left: number; initial: number; thickness: Float64Array;
};
export type ThinFilm2D = {
  readonly nx: number; readonly ny: number; readonly dx: number; readonly dy: number;
  readonly tick: number; readonly time: number;
  /** One atomic step of 1e-9 to 3600 s. Throws, leaving the film untouched, if it would need more than 20 000 substeps. */
  advance(seconds: number): ThinFilmReceipt;
  ledger(): ThinFilmLedger;
  thickness(): Float64Array;
  /**
   * The field at cell centres as a triangle mesh in the plane's frame: x along
   * the plane, y the thickness, z across; counter-clockwise seen from +y.
   */
  surface(): {tick: number; positions: Float64Array; indices: number[]};
  checkpoint(): ThinFilmCheckpoint;
};
/** A viscous film of varying thickness on a tilted rectangle, in the lubrication limit. */
export function createThinFilm2D(options: ThinFilmOptions): ThinFilm2D;
