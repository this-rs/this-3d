import type {Vec3Array} from '../src/index.js';

export interface GroundSkinOptions {
  nx: number;
  nz: number;
  dx: number;
  /** `dx` by default. */
  dz?: number;
  /** m, one for each cell; flat at zero by default. */
  bedElevation?: ArrayLike<number>;
  /** Where the corner of the first cell is drawn. */
  origin?: Vec3Array;
  /** Whether its edges have a side that goes down to the bed; true by default. */
  sides?: boolean;
}
export interface GroundSkin {
  /** Three numbers a point; the same array from one update to the next. */
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  /** Three points a triangle, counter-clockwise from outside. Another array when `update` says so. */
  readonly indices: Uint32Array;
  readonly vertices: number;
  /** m of grains in each cell. True when there are other triangles than before: where nothing lies on the bed, none is drawn. */
  update(depth: ArrayLike<number>): boolean;
}
/** The surface of a layer of grains, or of any depth over a bed, as numbers for whoever draws. */
export function createGroundSkin(options: GroundSkinOptions): GroundSkin;
