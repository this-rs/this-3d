export interface ShallowWaterOptions {
  /** Metres, on a uniform mesh with a flat bed. */
  cellWidth: number;
  /** Metres per second squared. Defaults to 9.81. */
  gravity?: number;
  /** Both ends wrap (default) or are reflecting, impermeable walls. */
  boundary?: 'periodic' | 'reflecting';
  /** Opt in to initially dry cells with exactly zero discharge and no minimum wet depth. */
  allowDry?: boolean;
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
export interface ShallowWater1D {
  /** Copies detached from the solver. */
  state(): ShallowWaterState;
  /** Advance the given seconds or throw without changing state. */
  advance(seconds: number): {time: number; substeps: number};
}
export function createShallowWater1D(options: ShallowWaterOptions): ShallowWater1D;
