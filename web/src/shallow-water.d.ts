import type {CheckpointMigrationMode} from './index.js';
/** What rubs on the ground, of one kind; one value, or one for each cell. Only with `order: 2`. */
export type WaterFriction =
  /** Manning's n, in s/m^⅓: a turbulent river. */
  | {manning: number | readonly number[] | Float64Array}
  /** The Darcy–Weisbach factor. */
  | {darcy: number | readonly number[] | Float64Array}
  /** The kinematic viscosity, in m²/s, of a sheet that runs smoothly: it is dragged by 3νu/h. */
  | {laminar: number | readonly number[] | Float64Array};
/** Water that a cell receives before the rest moves, in m³ (in m², of a reach one metre wide); below nothing, that it gives. */
export interface WaterExchange {
  /** At most one row for each cell. It cannot give more than it has. */
  cell: number;
  volume: number;
}
export interface ShallowWaterBedMotion {
  /** Final signed height change in metres per cell. Ramp starts at t=0. */
  offsets: readonly number[] | Float64Array;
  /** Ramp length in seconds. Thereafter the final bed is held. */
  duration: number;
  /** Opt-in hydrostatic load/work diagnostic density, in kg/m³ (1–25000). */
  hydrostaticDensity?: number;
}
export interface ShallowWaterOptions {
  /** Metres, on a uniform mesh. */
  cellWidth: number;
  /** Metres per second squared. Defaults to 9.81. */
  gravity?: number;
  /** Both ends wrap (default) or are reflecting, impermeable walls. */
  boundary?: 'periodic' | 'reflecting';
  /** Opt in to initially dry cells with exactly zero discharge and no minimum wet depth. */
  allowDry?: boolean;
  /** Static piecewise-constant bed elevations in metres, one per cell. Defaults to flat. */
  bedElevation?: readonly number[] | Float64Array;
  /**
   * 1, the default: constant in each cell, a little water at rest wears a wave down. 2: straight lines in each cell and
   * Heun's rule, for about four times the work; `bedMotion` is not for it.
   */
  order?: 1 | 2;
  friction?: WaterFriction;
  /** m/s²: what draws the water along besides its own pressure, as g sin θ does down a plane. Only with `order: 2`. */
  pull?: number;
  /** Prescribed linear bed ramp in a reflecting, strictly wet reach. */
  bedMotion?: ShallowWaterBedMotion;
  /** Trusted same-build state with matching grid, boundary, and bed schedule. */
  snapshot?: ShallowWaterCheckpoint;
  checkpointMigration?: CheckpointMigrationMode;
  /** Cell-average depth in metres; strictly wet unless allowDry is true. */
  depth: readonly number[] | Float64Array;
  /** Cell-average depth times horizontal velocity, in m²/s. Defaults to zero. */
  discharge?: readonly number[] | Float64Array;
}
export interface ShallowWaterState {
  time: number;
  depth: Float64Array;
  discharge: Float64Array;
}
export interface ShallowWaterCheckpoint extends ShallowWaterState {
  format: 'this-3d.shallow-water/1';
  producer: string;
  readonly stateCodec?: string;
  config: string;
  bedHydrostatics?: {workOnWater: number; initialMechanicalEnergy: number};
}
export interface ShallowWaterBedHydrostatics {
  time: number;
  /** Hydrostatic downward load magnitude over the whole bed, in N. */
  totalDownwardLoad: number;
  /** Load magnitude in N over cells with a nonzero prescribed stroke. */
  actuatedDownwardLoad: number;
  /** Accumulated signed hydrostatic work supplied by the bed, in J. */
  workOnWater: number;
  kineticEnergy: number;
  potentialEnergy: number;
  /** Mechanical energy change minus bed work, in J; not an exact dissipation ledger. */
  energyResidual: number;
}
export interface ShallowWaterCellImpulse {
  /** Zero-based cell index. A cell may receive at most one impulse in a batch. */
  cell: number;
  /** Signed streamwise impulse in N·s for the model's one-metre width. */
  impulse: number;
}
export interface ShallowWaterImpulseBatch {
  /** Current pre-step time from state(), in seconds. Stale batches are rejected. */
  atTime: number;
  /** Fluid mass density in kg/m³, used for the impulse-to-discharge conversion. */
  density: number;
  /** Impulses applied before flux integration; already-wet cells only. */
  impulses: readonly ShallowWaterCellImpulse[];
}
export interface ShallowWater1D {
  /** Copies detached from the solver. */
  state(): ShallowWaterState;
  /** Detached bed elevations at the committed time in metres. */
  bedElevation(): Float64Array;
  /** Committed hydrostatic/energy diagnostics, only with hydrostaticDensity. */
  bedHydrostatics(): ShallowWaterBedHydrostatics | undefined;
  checkpoint(): ShallowWaterCheckpoint;
  /** Advance the given seconds or throw without changing state. */
  advance(seconds: number, source?: ShallowWaterImpulseBatch | (Partial<ShallowWaterImpulseBatch> & {exchange: readonly WaterExchange[]})): {time: number; substeps: number};
  /**
   * Of the last advance: the momentum that walls, the bed, what rubs on it, `pull` and the water exchanged gave this
   * water, over its density, in m³/s for a metre of width.
   */
  momentumGiven(): {walls: number; bed: number; friction: number; pull: number; exchange: number};
}
export function createShallowWater1D(options: ShallowWaterOptions): ShallowWater1D;
