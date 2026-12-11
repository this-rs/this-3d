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
  /** Advance the given seconds or throw without changing state. */
  advance(seconds: number, source?: ShallowWaterImpulseBatch): {time: number; substeps: number};
}
export function createShallowWater1D(options: ShallowWaterOptions): ShallowWater1D;
