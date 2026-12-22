/** One tile of ground: `heights` go z by z, then x by x, (cells x + 1 + 2 · apron) × (cells z + 1 + 2 · apron) of them, in metres. */
export interface CellTile {
  cells: [number, number];
  /** Metres along x and z. */
  size: [number, number];
  /** Cells for which `heights` go on beyond the border, on every side (0..8). */
  apron: number;
  /** Metres that a view hangs below its border, so that no crack shows against another level of the next tile. */
  skirt: number;
  /** Metres to one unit of the file. */
  quantum: number;
  heights: Float32Array;
}
/**
 * A tile as the bytes of a file. A height is a whole number of `quantum` metres (default 1/128), counted from the same
 * zero in every tile, so that two tiles that share a border say the same numbers there.
 */
export function encodeTile(tile: {cells: readonly [number, number]; size: readonly [number, number]; apron?: number; heights: ArrayLike<number>; quantum?: number; skirt?: number}): Uint8Array;
/** Throws a TypeError for a file cut short, changed on its way, or of another kind. */
export function decodeTile(bytes: Uint8Array | ArrayBuffer): CellTile;
/** The widest gap between any two of the levels along the border of a tile. `steps` are the cells of the finest grid to one of each level. */
export function skirtOf(finest: {cells: readonly [number, number]; apron?: number; heights: ArrayLike<number>}, steps: readonly number[]): number;
export interface CellMesh {
  /** x, y, z about the middle of the tile: one vertex for each height, then the lower edge of the skirt. */
  positions: Float32Array;
  /** Four 16-bit parts, to be read as −1..1; the fourth is nothing. */
  normals: Int16Array;
  low: number;
  high: number;
}
/** What a view draws of a tile. Its triangles, `tileIndex`, are those that the world collides with. */
export function tileMesh(tile: Pick<CellTile, 'cells' | 'size'> & Partial<Pick<CellTile, 'apron' | 'skirt'>> & {heights: ArrayLike<number>}, options?: {skirt?: number}): CellMesh;
/** The triangles of every tile of so many cells. */
export function tileIndex(cells: readonly [number, number], options?: {skirt?: boolean}): Uint16Array | Uint32Array;
/** Bytes of main memory that a tile takes once it is ground, all together. */
export function groundBytes(tile: {cells: readonly [number, number]; apron?: number}): number;
