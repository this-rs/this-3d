/** Cell-centred, row-major x + nx*z. Depth is m; discharge components are m²/s. */
export interface ShallowWater2DState {
  time: number;
  depth: Float64Array;
  dischargeX: Float64Array;
  dischargeZ: Float64Array;
}
export interface ShallowWater2DCheckpoint extends ShallowWater2DState {
  format: 'this-3d.shallow-water-2d/1';
  producer: string;
  config: string;
}
export interface ShallowWater2DOptions {
  nx: number;
  nz: number;
  /** Cell dimensions in metres. */
  dx: number;
  dz: number;
  gravity?: number;
  boundary?: 'periodic' | 'reflecting';
  depth: readonly number[] | Float64Array;
  dischargeX?: readonly number[] | Float64Array;
  dischargeZ?: readonly number[] | Float64Array;
  /** Trusted same-producer state with matching grid, gravity, and boundary. */
  snapshot?: ShallowWater2DCheckpoint;
}
export interface ShallowWater2D {
  state(): ShallowWater2DState;
  checkpoint(): ShallowWater2DCheckpoint;
  /** Advance seconds atomically with a bounded adaptive CFL budget. */
  advance(seconds: number): {time: number; substeps: number};
}
export function createShallowWater2D(options: ShallowWater2DOptions): ShallowWater2D;
