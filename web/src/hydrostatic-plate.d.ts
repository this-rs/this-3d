import type {CheckpointMigrationMode} from './index.js';
import type {NetworkReport} from './coupling-network.js';
export type HydrostaticPlateSupport = (
  /** Legacy full cell of a unit-width reach. */
  {cell: number; interval?: never} |
  /** Physical start and end in metres measured from the left reflecting wall. */
  {cell?: never; interval: readonly [number, number]}
) & {
  /** Kilograms. */
  mass: number;
  /** Metres relative to the authored local bed; default zero. */
  restDisplacement?: number;
  /** Constant upward support force, in N; default zero. */
  preload?: number;
  /** Linear restoring stiffness (N/m), nonnegative. */
  stiffness: number;
  /** Linear damping (N·s/m), nonnegative. */
  damping: number;
  /** Metres relative to the authored local bed; default zero. */
  initialDisplacement?: number;
  /** Upward m/s; default zero. */
  initialVelocity?: number;
};
export interface HydrostaticPlateWater {
  depth: Float64Array;
  discharge: Float64Array;
}
export interface HydrostaticPlateOptions {
  cellWidth: number;
  /** m/s²; default 9.81. */
  gravity?: number;
  /** Water mass density in kg/m³. */
  density: number;
  bedElevation?: readonly number[] | Float64Array;
  depth: readonly number[] | Float64Array;
  discharge?: readonly number[] | Float64Array;
  plate: HydrostaticPlateSupport;
  /** Trusted same-producer checkpoint with matching authored inputs. */
  snapshot?: HydrostaticPlateCheckpoint;
  checkpointMigration?: CheckpointMigrationMode;
}
export interface HydrostaticPlateCheckpoint {
  format: 'this-3d.hydrostatic-plate/1';
  producer: string;
  readonly stateCodec?: string;
  config: string;
  tick: number;
  displacement: number;
  velocity: number;
  waterWork: number;
  water: HydrostaticPlateWater;
}
export interface HydrostaticPlateState {
  tick: number;
  time: number;
  displacement: number;
  velocity: number;
  /** Accumulated signed hydrostatic work from the moving bed into water (J). */
  waterWork: number;
  bedElevation: Float64Array;
  water: HydrostaticPlateWater;
}
export interface HydrostaticPlateReceipt {
  tick: number;
  atTick: number;
  time: number;
  downwardWaterLoad: number;
  upwardSupportForce: number;
  weight: number;
  netUpwardForce: number;
  displacement: number;
  velocity: number;
  stroke: number;
  waterStepWork: number;
  substeps: number;
}
export interface HydrostaticPlate1D {
  state(): HydrostaticPlateState;
  checkpoint(): HydrostaticPlateCheckpoint;
  /** Advance one common 60 Hz tick; stale/invalid or unsafe inputs publish nothing. */
  step(atTick: number): HydrostaticPlateReceipt;
  /** What has passed between its sides, which are those of a network, and what their accounts missed. */
  exchange(): NetworkReport;
  dispose(): void;
}
export function createHydrostaticPlate1D(options: HydrostaticPlateOptions): HydrostaticPlate1D;

export interface HydrostaticPlateWater2D {
  depth: Float64Array;
  dischargeX: Float64Array;
  dischargeZ: Float64Array;
}
export interface HydrostaticPlate2DOptions {
  nx: number;
  nz: number;
  /** Grid dimensions in metres per cell. Domain origin is the lower cell corner. */
  dx: number;
  dz: number;
  gravity?: number;
  density: number;
  /** Row-major cell averages, strictly wet. */
  depth: readonly number[] | Float64Array;
  dischargeX?: readonly number[] | Float64Array;
  dischargeZ?: readonly number[] | Float64Array;
  plate: {
    /** Physical rectangle [x0,z0,x1,z1] in metres, with positive overlap area. */
    footprint: readonly [number,number,number,number];
    mass: number;
    stiffness: number;
    damping: number;
    preload?: number;
    restDisplacement?: number;
    initialDisplacement?: number;
    initialVelocity?: number;
  };
  /** Re-evaluate the coupled source at 1, 2, 4 or 8 equal subdivisions of each 60 Hz tick; default 1. */
  couplingSubsteps?: 1 | 2 | 4 | 8;
  snapshot?: HydrostaticPlate2DCheckpoint;
  checkpointMigration?: CheckpointMigrationMode;
}
export interface HydrostaticPlate2DCheckpoint {
  readonly format: 'this-3d.hydrostatic-plate-2d/1';
  readonly producer: string;
  readonly stateCodec?: string;
  readonly config: string;
  readonly tick: number;
  readonly displacement: number;
  readonly velocity: number;
  readonly waterWork: number;
  readonly plateFluidWork: number;
  readonly water: HydrostaticPlateWater2D;
}
export interface HydrostaticPlate2DState {
  tick: number;
  time: number;
  displacement: number;
  velocity: number;
  displacedVolume: number;
  waterWork: number;
  plateFluidWork: number;
  bedElevation: Float64Array;
  water: HydrostaticPlateWater2D;
}
export interface HydrostaticPlate2DReceipt {
  tick: number;
  atTick: number;
  time: number;
  downwardWaterLoad: number;
  endpointWaterLoad: number;
  upwardSupportForce: number;
  weight: number;
  netUpwardForce: number;
  displacement: number;
  velocity: number;
  stroke: number;
  displacedVolumeChange: number;
  waterStepWork: number;
  plateStepFluidWork: number;
  exchangeResidual: number;
  substeps: number;
}
export interface HydrostaticPlate2D {
  state(): HydrostaticPlate2DState;
  checkpoint(): HydrostaticPlate2DCheckpoint;
  /** Accept exactly one World-sized 1/60 s reference step, or leave both states unchanged. */
  step(atTick: number): HydrostaticPlate2DReceipt;
  /** What has passed between its sides, which are those of a network, and what their accounts missed. */
  exchange(): NetworkReport;
  dispose(): void;
}
export function createHydrostaticPlate2D(options: HydrostaticPlate2DOptions): HydrostaticPlate2D;

type PlatePair<T> = [T, T];
export interface HydrostaticPlatePair2DOptions extends Omit<HydrostaticPlate2DOptions, 'plate'|'snapshot'> {
  /** Exactly two footprints with disjoint interiors and no shared raster cell, in author order. */
  plates: readonly [HydrostaticPlate2DOptions['plate'], HydrostaticPlate2DOptions['plate']];
  snapshot?: HydrostaticPlatePair2DCheckpoint;
  checkpointMigration?: CheckpointMigrationMode;
}
export interface HydrostaticPlatePair2DCheckpoint {
  readonly format: 'this-3d.hydrostatic-plate-pair-2d/1';
  readonly producer: string;
  readonly stateCodec?: string;
  readonly config: string;
  readonly tick: number;
  readonly plates: PlatePair<Pick<HydrostaticPlate2DState,'displacement'|'velocity'|'waterWork'|'plateFluidWork'>>;
  readonly water: HydrostaticPlateWater2D;
}
export interface HydrostaticPlatePair2DState extends Omit<HydrostaticPlate2DState,
  'displacement'|'velocity'|'waterWork'|'plateFluidWork'> {
  /** Includes each plate's own displacement volume and work. */
  plates: PlatePair<HydrostaticPlatePair2DCheckpoint['plates'][number] & {displacedVolume:number}>;
}
export interface HydrostaticPlatePair2DReceipt extends Pick<HydrostaticPlate2DReceipt,'tick'|'atTick'|'time'|'substeps'> {
  plates: PlatePair<Omit<HydrostaticPlate2DReceipt,'tick'|'atTick'|'time'|'substeps'>>;
}
export interface HydrostaticPlatePair2D {
  state(): HydrostaticPlatePair2DState;
  checkpoint(): HydrostaticPlatePair2DCheckpoint;
  /** Stage both plates and the common reflecting basin atomically. */
  step(atTick:number): HydrostaticPlatePair2DReceipt;
  /** What has passed between its sides, which are those of a network, and what their accounts missed. */
  exchange(): NetworkReport;
  dispose(): void;
}
export function createHydrostaticPlatePair2D(options:HydrostaticPlatePair2DOptions):HydrostaticPlatePair2D;
