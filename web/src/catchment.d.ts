/** Metres except where indicated. Cell index is x + nx*z. */
export interface CatchmentOptions {
  /** 1–512 cells per axis, up to 65,536 cells. */
  nx: number;
  nz: number;
  /** Square cell width, 0.01–1000 m. */
  dx: number;
  /** Ground elevation. A scalar sets a uniform field. */
  bed: number | ArrayLike<number>;
  /** Initial liquid depth and frozen water equivalent in m. Outlets must start empty. */
  depth?: number | ArrayLike<number>;
  ice?: number | ArrayLike<number>;
  snow?: number | ArrayLike<number>;
  /** Fraction 0–1. Defaults to a function of the steepest downhill grade. */
  permeability?: number | ArrayLike<number>;
  /** Cells at or below this initial elevation receive runoff. No direct precipitation on outlets. */
  lakeLevel?: number;
  /** Optional constant receiving area in m². Stage rises by delivered volume / area.
   * Inflow only, fixed shore topology. Omit for a prescribed stage. */
  lakeArea?: number;
  /** Make the outer row and column on each side one-way outlets at their bed elevations.
   * Requires at least 3×3. Lake cells take priority. Default closed walls. */
  openEdges?: boolean;
}
export interface CatchmentForcing {
  /** Water equivalent in mm/h. */
  rain?: number;
  snow?: number;
  hail?: number;
  /** °C. */
  temperature?: number;
  /** Net absorbed energy flux in W/m². */
  netRadiation?: number;
  /** Override netRadiation for cells with snow, W/m². */
  snowRadiation?: number;
}
/** Cumulative volumes in m³ of water equivalent unless otherwise noted. */
export interface CatchmentLedger {
  /** Elapsed seconds. */
  time: number;
  initial: number;
  input: number;
  infiltrated: number;
  evaporated: number;
  /** Internal phase changes. */
  melted: number;
  frozen: number;
  /** Discharge to the lake and to other open boundaries respectively. */
  lake: number;
  escaped: number;
  /** Current stage, m. */
  lakeLevel: number | undefined;
  /** Storage on land, including ice and snow. */
  volume: number;
  liquid: number;
  ice: number;
  snow: number;
  /** volume + lake + escaped + infiltrated + evaporated − initial − input. */
  residual: number;
}
export interface Catchment {
  readonly nx: number;
  readonly nz: number;
  readonly dx: number;
  /** Live views for rendering. Treat as read-only. Water equivalent in m. */
  readonly depth: Readonly<Float64Array>;
  readonly ice: Readonly<Float64Array>;
  readonly snow: Readonly<Float64Array>;
  /** Signed outgoing flux divided by local depth, m/s, last routing step. */
  readonly velocityX: Readonly<Float64Array>;
  readonly velocityZ: Readonly<Float64Array>;
  /** 1 µs to 60 s. Omit forcing for transport alone. Pass {} for drying at 0°C.
   * At most one cell crossing per substep (≤10 s). Use short intervals to resolve fast flows. */
  advance(seconds: number, fall?: CatchmentForcing): void;
  ledger(): CatchmentLedger;
}
export function createCatchment(options: CatchmentOptions): Catchment;
