/**
 * A procedural relief. Every field is optional and defaults to
 * `defaultReliefRecipe`; a value outside its range is refused with a
 * `RangeError` that names the field. Unknown fields are refused.
 */
export type ReliefRecipe = {
  /** Safe integer or bigint in 0..2^64-1. A different seed gives an unrelated relief. */
  seed?: number | bigint;
  /** Height of the lowest ground, metres, -1e6..1e6. */
  base?: number;
  /** Height span of the octave sum, metres, 0..20000. */
  amplitude?: number;
  /** Horizontal size of the largest features, metres, 1..1e6. */
  wavelength?: number;
  /** Integer number of octaves, 1..12. */
  octaves?: number;
  /** Frequency ratio between two octaves, 1.5..4. */
  lacunarity?: number;
  /** Amplitude ratio between two octaves, 0..1. */
  gain?: number;
  /** 0 keeps rolling hills, 1 folds every octave into sharp ridges. */
  ridge?: number;
  /** Height of one terrace, metres, 0..10000; 0 disables terraces. */
  terraceStep?: number;
  /** 0 leaves the slope untouched, 1 gives flat treads and steep risers. */
  terraceStrength?: number;
  /** Height of the escarpments, metres, 0..10000; 0 disables cliffs. */
  cliffHeight?: number;
  /** Horizontal size of the plateaus the cliffs bound, metres, 1..1e6. */
  cliffWavelength?: number;
  /** 0 gives a gentle ramp, 1 a near-vertical face. */
  cliffSharpness?: number;
};

/** The Rust `ReliefRecipe::default()`, frozen. */
export const defaultReliefRecipe: Readonly<Required<ReliefRecipe>>;

/** Nadir in the observer's local east/up/south frame. Coordinates in
 * degrees. Elevations relative to the landing point, sea level offshore. */
export type NadirRecipe = {source: 'nadir'; latitude?: number; longitude?: number};

export type TerrainTileRequest = {
  recipe: ReliefRecipe | NadirRecipe;
  /** Integer tile coordinates: the tile spans `x * size .. (x + 1) * size` metres, `size = cells * cellSize`. */
  x: number;
  z: number;
  /** Cells per side at level 0, 1..256, a multiple of `2 ** lod`. */
  cells: number;
  /** Cell side at level 0, metres, 0.001..10000. */
  cellSize: number;
  /** 0 (default) is full detail; level n keeps one sample out of `2 ** n` per axis, 0..8. */
  lod?: number;
  /** Order of `heights`. Default `'row-major'`; `'column-major'` suits Rapier height fields. */
  heightOrder?: 'row-major' | 'column-major';
  /** Also return the seam-preserving 2:1 index buffer. Needs an even number of at least 4 cells at `lod`. */
  coarseView?: boolean;
};

/** One generated tile. Every typed array owns its ArrayBuffer and can be transferred. */
export type TerrainTile = {
  /** Identity of the data: equal keys mean bit-identical buffers, on every target. */
  key: string;
  x: number;
  z: number;
  lod: number;
  /** Cells per side at this level: `request.cells / 2 ** lod`. */
  cells: number;
  /** Cell side at this level, metres: `request.cellSize * 2 ** lod`. */
  cellSize: number;
  /** Tile side, metres, the same at every level. */
  size: number;
  /** World-space XYZ, `(cells + 1) ** 2` vertices, row-major: index `j * (cells + 1) + i` is `i` steps along +x, `j` along +z. */
  positions: Float32Array;
  /** Unit normals, one per vertex. */
  normals: Float32Array;
  /**
   * `cells * cells * 6` triangle indices, counter-clockwise seen from +y. Each
   * cell is split from vertex `(i + 1, j)` to vertex `(i, j + 1)`, as a Rapier
   * height field splits it: the mesh and that collider are one surface.
   */
  indices: Uint32Array;
  /** The y of every vertex, in `heightOrder`. */
  heights: Float32Array;
  heightOrder: 'row-major' | 'column-major';
  /** Lowest and highest vertex height, metres. */
  minHeight: number;
  maxHeight: number;
  /** With `coarseView`: alternate indices into the same vertices that keep every border vertex. */
  coarseIndices?: Uint32Array;
  /** With `coarseView`: conservative vertical distance to the full-detail surface, metres. */
  coarseError?: number;
};

export type TerrainTiles = {
  /** 16 hexadecimal digits identifying the recipe, defaults applied. Part of every tile key. */
  recipeFingerprint(recipe: ReliefRecipe | NadirRecipe): string;
  /** Validate a request and return the key of its tile without generating it. */
  tileKey(request: TerrainTileRequest): string;
  /**
   * Generate one tile. Allocates the returned object and its typed arrays,
   * nothing else once the instance has produced a tile of that size.
   * Throws `TypeError` for a malformed request, `RangeError` for a value out
   * of range; the message names the field.
   */
  generateTile(request: TerrainTileRequest): TerrainTile;
  /** Release the WASM instance. Later calls throw. */
  dispose(): void;
};

/**
 * Instantiate the terrain kernel from the bytes of `terrain.wasm`
 * (`bash wasm/build.sh --terrain`) or from a compiled `WebAssembly.Module`.
 * The module has no imports. Use one instance per Worker.
 */
export function createTerrainTiles(wasm: Uint8Array | WebAssembly.Module): Promise<TerrainTiles>;

/** The ArrayBuffers of a tile, for `postMessage(tile, terrainTileTransferList(tile))`. */
export function terrainTileTransferList(tile: TerrainTile): ArrayBuffer[];
