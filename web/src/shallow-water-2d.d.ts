import type {CheckpointMigrationMode} from './index.js';
import type {WaterExchange,WaterFriction} from './shallow-water.js';
/** Cell-centred, row-major x + nx*z. Depth is m; discharge components are m²/s. */
export interface ShallowWater2DState {
  time: number;
  depth: Float64Array;
  dischargeX: Float64Array;
  dischargeZ: Float64Array;
}
export interface ShallowWater2DCheckpoint extends ShallowWater2DState {
  format: 'this-3d.shallow-water-2d/5';
  producer: string;
  readonly stateCodec?: string;
  config: string;
  drainedVolume: number;
  outletVolumes: number[];
}
export type ShallowWaterOutletSide = '-x' | '+x' | '-z' | '+z';
export interface ShallowWaterOutlet {
  side: ShallowWaterOutletSide;
  /** Row along X walls or column along Z walls, zero-based. */
  index: number;
  /** Absolute crest elevation in m, on the bed datum. */
  crest: number;
  coefficient: number;
}
export interface ShallowWater2DOptions {
  nx: number;
  nz: number;
  /** Cell dimensions in metres. */
  dx: number;
  dz: number;
  gravity?: number;
  boundary?: 'periodic' | 'reflecting';
  /** Opt in to zero depth and conservative wetting; shallow films have zero discharge. */
  allowDry?: boolean;
  /** One free-draining +X face, with absolute crest elevation in metres and coefficient [0,1].
   * Only with reflecting boundaries and allowDry. The face spans one row of width dz. */
  outlet?: {row: number; crest: number; coefficient: number};
  /** Up to 64 distinct boundary faces. Mutually exclusive with outlet. */
  outlets?: readonly ShallowWaterOutlet[];
  depth: readonly number[] | Float64Array;
  dischargeX?: readonly number[] | Float64Array;
  dischargeZ?: readonly number[] | Float64Array;
  /** Static cell elevations in metres, [-10000, 10000]; omitted means zero. */
  bedElevation?: readonly number[] | Float64Array;
  /** 1, the default: constant in each cell. 2: straight lines in each cell and Heun's rule, for about four times the work. */
  order?: 1 | 2;
  /** Only with `order: 2`. */
  friction?: WaterFriction;
  /** m/s², along x and z: what draws the water along besides its own pressure. Only with `order: 2`. */
  pull?: readonly [number, number];
  /** Trusted same-producer state with matching grid, gravity, boundary, and authored bed. */
  snapshot?: ShallowWater2DCheckpoint;
  checkpointMigration?: CheckpointMigrationMode;
}
export interface ShallowWater2D {
  state(): ShallowWater2DState;
  bedElevation(): Float64Array;
  checkpoint(): ShallowWater2DCheckpoint;
  /** Cumulative discharged volume in m³; zero without an outlet. */
  drainedVolume(): number;
  /** Detached per-face cumulative volumes in m³, in canonical side/index order. */
  outletLedger(): {side: ShallowWaterOutletSide; index: number; volume: number}[];
  /** Advance seconds atomically with a bounded adaptive CFL budget. */
  advance(seconds: number, options?: {exchange?: readonly WaterExchange[]}): {time: number; substeps: number};
  /**
   * Of the last advance: the momentum along x and z that walls, outlets included, the bed, films brought to rest, what
   * rubs on the ground, `pull` and the water exchanged gave this water, over its density, in m⁴/s.
   */
  momentumGiven(): {walls: [number, number]; bed: [number, number]; film: [number, number]; friction: [number, number]; pull: [number, number]; exchange: [number, number]};
}
export function createShallowWater2D(options: ShallowWater2DOptions): ShallowWater2D;
