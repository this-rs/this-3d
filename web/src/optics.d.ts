import type {AssetCatalog} from './asset-catalog.js';
import type {SceneV2} from './scene-schema.js';

/** Map one linear Float32 guide channel to clamped sRGB8, using the renderer's transfer curve. */
export function encodeSrgbByte(linear: number): number;

export type OpticsOptions = {
  /** Fraction of valid history to blend, 0 to 0.95. Default 0. */
  historyWeight?: number;
  /** Discard temporal history, for example on a camera cut. */
  reset?: boolean;
  /** 1 centre sample (default) or 4 stratified samples in linear space. Changes reset history. */
  samples?: 1 | 4;
  /** The moment that the picture is of, in seconds. A `grain` changes with it. Default 0. */
  time?: number;
  /** What the `asset` nodes of the scene show. Those of its assets that are the same as in the last picture are not read again. */
  assetCatalog?: AssetCatalog;
  /**
   * Add the light that emitting surfaces throw on matte ones, which the tracer counts on the processor. Off by default.
   * It takes no `historyWeight`, and refuses what it cannot count: see `docs/same-picture.md`.
   */
  emissive?: OpticsEmissive;
};

export type OpticsEmissive = {
  /** Rays for each sample of a pixel: over the hemisphere, or with `area` on each glowing rectangle. */
  quality: 32 | 64 | 128 | 256 | 512;
  /** The most rays that one picture may cost, at most 16,777,216. A picture that would cost more is refused. */
  maxSecondaryRays: number;
  /** Count on the glowing surfaces themselves, which must all be rectangles. Far less noise for small ones. */
  area?: boolean;
};

export type OpticsGuides = {
  /** Spatially averaged linear RGB before temporal filtering, three floats per pixel. */
  color: Float32Array;
  /** Centre-ray camera-forward depth in metres. Zero denotes the background. */
  depth: Float32Array;
  /** Centre-ray first-hit IDs from 1 in lexical visible-node order. Zero denotes background. */
  ids: Uint32Array;
  /** Current to previous pixel displacement in XY pairs, right and down positive. */
  motion: Float32Array;
  /** Predicted depth in the previous view, zero when unavailable. */
  previousDepth: Float32Array;
};

export type OpticsRenderer = {
  /**
   * Return a copy of top-to-bottom sRGB RGBA8 pixels for the supported SceneV2 subset.
   * Each dimension must be 1..4096, with a total of at most 1,048,576 pixels.
   */
  render(scene: SceneV2, width: number, height: number, options?: OpticsOptions): Uint8ClampedArray<ArrayBuffer>;
  /** Copies of the last successful frame buffers in the same row order. */
  guides(): OpticsGuides;
  /**
   * What the last rendered scene asked for that this path did not draw: one
   * `path: reason` string per authored field, for example
   * `effects[0].text: accepted by the format, not rendered by this path`.
   * Empty when the traced image misses nothing it was asked.
   */
  unrendered(): string[];
  dispose(): void;
};

/** Supply trusted optics WASM bytes. Each instance has its own temporal history. */
export function createOpticsRenderer(wasm: Uint8Array): Promise<OpticsRenderer>;
