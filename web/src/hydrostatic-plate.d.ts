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
}
export interface HydrostaticPlateCheckpoint {
  format: 'this-3d.hydrostatic-plate/1';
  producer: string;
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
  dispose(): void;
}
export function createHydrostaticPlate1D(options: HydrostaticPlateOptions): HydrostaticPlate1D;
