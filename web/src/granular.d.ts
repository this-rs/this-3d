import type {CheckpointMigrationMode} from './index.js';

export type GranularSide = '-x' | '+x' | '-z' | '+z';
/** Grains given to a cell, in m³ of heap, or taken from it. */
export interface GranularExchange { cell: number; volume: number }

/** Cells go along x first: cell `i + nx * k`. Metres, seconds. */
export interface GranularLayerOptions {
  nx: number;
  nz: number;
  dx: number;
  /** `dx` by default. */
  dz?: number;
  /** m of grains over the bed, measured upright: one value, or one for each cell. */
  depth: number | ArrayLike<number>;
  /** The tangent of the angle at which the grains rest: 0.6 for dry sand. One value, or one for each cell. */
  friction: number | ArrayLike<number>;
  /** m; flat at zero by default. */
  bedElevation?: number | ArrayLike<number>;
  /** m/s², 9.81 by default: across the plane that heights are told from. */
  gravity?: number;
  /** m/s² along x and z: what draws the grains along that plane. For one that leans by θ along x, `gravity` is g cos θ and `pull` [g sin θ, 0]. */
  pull?: readonly [number, number];
  /** The sides over which grains fall; the others are walls. */
  open?: readonly GranularSide[];
  /** A checkpoint of a layer with the same options. */
  snapshot?: GranularLayerCheckpoint;
  checkpointMigration?: CheckpointMigrationMode;
}
export interface GranularLayerState {
  time: number;
  depth: Float64Array;
  /** m/s on the faces between cells along x: `nx + 1` in each row, from wall to wall. */
  speedX: Float64Array;
  /** m/s on the faces between rows: `nz + 1` rows of `nx`. */
  speedZ: Float64Array;
}
export interface GranularLayerCheckpoint extends GranularLayerState {
  format: 'this.granular-layer/1';
  producer: string;
  readonly stateCodec?: string;
  config: string;
  left: number[];
  closed: number[];
  awake: [number, number, number, number] | null;
}
export interface GranularStep {
  time: number;
  substeps: number;
  /** Whether anything still moves, or may be about to. A layer at rest is not worked on. */
  moving: boolean;
  /** m³ that fell over each open side in this step. */
  left: Record<GranularSide, number>;
  /** With lids: what was on its way under each cell's and was stopped, in m³·m/s along x and z. */
  stopped?: Float64Array;
}
export interface GranularLayer {
  /**
   * Whole, or not at all: a refusal changes nothing. `lids` tells for each cell the height that its grains cannot rise above, from the
   * same zero as the bed, `Infinity` where there is none: where they are up to it, none go in, and they may come out.
   */
  advance(seconds: number, given?: {exchange?: readonly GranularExchange[]; lids?: Float64Array}): GranularStep;
  state(): GranularLayerState;
  bedElevation(): Float64Array;
  /** m³ that it holds. */
  volume(): number;
  /** m³ that fell over each open side since the beginning. */
  left(): Record<GranularSide, number>;
  moving(): boolean;
  checkpoint(): GranularLayerCheckpoint;
}
export function createGranularLayer(options: GranularLayerOptions): GranularLayer;
