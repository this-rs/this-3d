import type {TickReceipt, WorldSnapshot} from './world.js';

export interface SpatialWaterCells {
  depth: Float64Array;
  discharge: Float64Array;
}

export interface SpatialWaterCheckpoint {
  readonly format: 'this-3d.spatial-water-exchange/2';
  readonly config: string;
  readonly tick: number;
  readonly water: SpatialWaterCells;
  readonly world: WorldSnapshot;
}

export interface SpatialWaterExchangeOptions {
  /** Width of an axial water cell in metres. Channel span is one metre. */
  cellWidth: number;
  /** Water mass density in kg/m³. */
  density: number;
  /** Requested mass in kg for the isolated unit cube. */
  bodyMass: number;
  /** Streamwise body velocity in m/s; default zero. */
  initialBodyVelocity?: number;
  /** Initial cell depths in metres across a flat periodic reach. */
  depth: readonly number[] | Float64Array;
  /** Initial streamwise cell discharge in m²/s; default zero. */
  discharge?: readonly number[] | Float64Array;
  /** Trusted same-build checkpoint with matching options. */
  snapshot?: SpatialWaterCheckpoint;
}

export interface SpatialWaterState {
  tick: number;
  time: number;
  bodyMass: number;
  /** Unwrapped streamwise x coordinate in metres. */
  bodyPosition: number;
  /** Streamwise body speed in m/s. */
  bodyVelocity: number;
  water: SpatialWaterCells;
}

export interface SpatialWaterReceipt {
  tick: number;
  /** Periodic cell under the body's pre-step centre. */
  cell: number;
  /** Signed requested impulses in N·s. The World receives the opposite. */
  waterImpulse: number;
  bodyImpulse: number;
  /** Measured World body momentum change in N·s (subject to solver rounding). */
  measuredBodyImpulse: number;
  world: TickReceipt;
}

export interface SpatialWaterExchange1D {
  state(): SpatialWaterState;
  checkpoint(): SpatialWaterCheckpoint;
  /** Stage and publish one common 60 Hz tick; an explicitly supplied impulse requires a wet cell. */
  step(atTick: number, waterImpulse?: number): Promise<SpatialWaterReceipt>;
  dispose(): void;
}

export function createSpatialWaterExchange1D(options: SpatialWaterExchangeOptions): Promise<SpatialWaterExchange1D>;
