export type Fluid3DBoundary = 'periodic' | 'free' | 'no-slip' | 'free/no-slip' | 'no-slip/free';
type Field = Float64Array | readonly number[];
export interface Fluid3DConfig {
  readonly size: readonly [number, number, number];
  readonly spacing: number;
  readonly boundary?: readonly [Fluid3DBoundary, Fluid3DBoundary, Fluid3DBoundary];
  /** X, Y and Z face velocities in m/s including the end planes. */
  readonly u?: Field;
  readonly v?: Field;
  readonly w?: Field;
  /** A cell-average passive fraction in [0, 1]. */
  readonly fraction?: Field;
}
export interface Fluid3DStep {
  /** Kinematic viscosity in m²/s. */
  readonly viscosity?: number;
  readonly acceleration?: readonly [number, number, number];
  readonly tolerance?: number;
  readonly maxIterations?: number;
  readonly maxCfl?: number;
  /** Required with a fraction. Maximum absolute change to projected velocity in m/s. */
  readonly maxVelocityCorrection?: number;
}
export interface Fluid3DReport {
  readonly time: number;
  readonly iterations: number;
  readonly projectedDivergenceRms: number;
  readonly transportedDivergenceRms: number;
  readonly maxVelocityCorrection: number;
}
export interface Fluid3D {
  advance(seconds: number, options?: Fluid3DStep): Fluid3DReport;
  state(): {time: number, u: Float64Array, v: Float64Array, w: Float64Array, fraction?: Float64Array};
  copyCellVelocities<T extends Float32Array | Float64Array>(out: T): T;
  copyFraction<T extends Float32Array | Float64Array>(out: T): T;
}
export function createFluid3D(wasm: Uint8Array | ArrayBuffer | WebAssembly.Module, config: Fluid3DConfig): Promise<Fluid3D>;
