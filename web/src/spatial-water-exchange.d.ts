import type {CheckpointMigrationMode} from './index.js';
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
  /**
   * Opt in to automatic local linear drag, in kg/s (0–1000).
   * Omit for host-directed impulses; explicit impulses are rejected when set.
   */
  dragCoefficient?: number;
  /** Trusted same-build checkpoint with matching options. */
  snapshot?: SpatialWaterCheckpoint;
  checkpointMigration?: CheckpointMigrationMode;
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
  /** Signed input or computed impulses in N·s. The World receives the opposite. */
  waterImpulse: number;
  bodyImpulse: number;
  /** Measured World body momentum change in N·s (subject to solver rounding). */
  measuredBodyImpulse: number;
  world: TickReceipt;
}

export interface SpatialWaterExchange1D {
  state(): SpatialWaterState;
  checkpoint(): SpatialWaterCheckpoint;
  /** Stage one common 60 Hz tick. Manual input requires a wet source;
   * automatic drag vanishes over dry cells and does not accept a manual impulse. */
  step(atTick: number, waterImpulse?: number): Promise<SpatialWaterReceipt>;
  dispose(): void;
}

export function createSpatialWaterExchange1D(options: SpatialWaterExchangeOptions): Promise<SpatialWaterExchange1D>;

export type WaterXZ = readonly [number, number];
export interface SpatialWaterExchange2DOptions {
  nx: number;
  nz: number;
  /** Cell dimensions in metres. Grid is flat, reflecting, centred on (0,0). */
  dx: number;
  dz: number;
  /** kg/m³ and kg respectively. */
  density: number;
  bodyMass: number;
  /** Initial horizontal world position (m) and velocity (m/s). */
  initialBodyPosition?: WaterXZ;
  initialBodyVelocity?: WaterXZ;
  /** Row-major cell averages, strictly wet. */
  depth: readonly number[] | Float64Array;
  dischargeX?: readonly number[] | Float64Array;
  dischargeZ?: readonly number[] | Float64Array;
  /** Opt-in frozen-source linear drag, kg/s (0–1000). Explicit impulses are then rejected. */
  dragCoefficient?: number;
  snapshot?: SpatialWaterExchange2DCheckpoint;
  checkpointMigration?: CheckpointMigrationMode;
}
export interface SpatialWaterExchange2DCheckpoint {
  readonly format: 'this-3d.spatial-water-exchange-2d/1';
  readonly config: string;
  readonly tick: number;
  readonly world: WorldSnapshot;
  readonly water: import('./shallow-water-2d.js').ShallowWater2DCheckpoint;
}
export interface SpatialWaterExchange2DState {
  tick: number;
  time: number;
  bodyMass: number;
  bodyPosition: [number,number];
  bodyVelocity: [number,number];
  water: Pick<import('./shallow-water-2d.js').ShallowWater2DState,'depth'|'dischargeX'|'dischargeZ'>;
}
export interface SpatialWaterExchange2DReceipt {
  tick: number;
  /** Row-major cells and bilinear weights at the actual pre-step COM. */
  stencil: {cell:number;weight:number}[];
  waterImpulse: [number,number];
  bodyImpulse: [number,number];
  measuredBodyImpulse: [number,number];
  world: TickReceipt;
}
export interface SpatialWaterExchange2D {
  state(): SpatialWaterExchange2DState;
  checkpoint(): SpatialWaterExchange2DCheckpoint;
  /** One atomic 60 Hz tick. The optional manual impulse in N·s is disallowed in automatic mode. */
  step(atTick: number, waterImpulse?: WaterXZ): Promise<SpatialWaterExchange2DReceipt>;
  dispose(): void;
}
export function createSpatialWaterExchange2D(options: SpatialWaterExchange2DOptions): Promise<SpatialWaterExchange2D>;
