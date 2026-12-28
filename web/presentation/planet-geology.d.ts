export interface PlanetGeologyOptions {
  /** Unsigned 32-bit integer, default 24. */
  seed?: number;
  /** Metres, default 6,371,000. Sets the horizontal length scale. */
  radius?: number;
  /** Metres above the reference datum, default zero. */
  seaLevel?: number;
}

export interface PlanetGeologySample {
  /** Metres above the configured sea level. */
  elevation: number;
  /** Signed crater and rim contribution in metres. */
  impact: number;
  /** Dimensionless indices in [0, 1]. */
  continentality: number;
  convergence: number;
  divergence: number;
  volcanism: number;
  hardness: number;
}

export interface PlanetDrainageOptions {
  /** Square side in cells, 3 to 257. */
  size: number;
  /** Cell pitch in metres, default 1,000. */
  spacing?: number;
  /** Morphological passes, 0 to 32. Default 6. */
  steps?: number;
  /** Uniform water depth in metres per pass, default 1. */
  rainfall?: number;
  /** Row-major metres relative to sea level. Copied before use. */
  elevation: ArrayLike<number>;
  /** Resistance to entrainment, [0, 1] per cell, default 0.5. */
  hardness?: ArrayLike<number>;
}

export interface PlanetGeologyWindowOptions extends Omit<PlanetDrainageOptions, 'elevation' | 'hardness' | 'size'> {
  /** Centre latitude in degrees, default 0. */
  lat?: number;
  /** Centre longitude in degrees, east positive, default 0. */
  lon?: number;
  /** Square side in cells, default 65. */
  size?: number;
}

export interface PlanetDrainage {
  size: number;
  spacing: number;
  steps: number;
  /** Metres above sea level after all passes. */
  elevation: Float64Array;
  initial: Float64Array;
  /** Cumulative bed depths in metres. */
  erosion: Float64Array;
  deposition: Float64Array;
  /** Accumulated water depth in metres on the final drainage network. */
  flow: Float64Array;
  /** Downstream index on the final bed, or -1 at an outlet or sink. */
  receiver: Int32Array;
  /** Gradient magnitude in metres per metre. */
  slope: Float64Array;
  /** Wetness index in [0, 1]. */
  moisture: Float64Array;
  /** Cumulative sediment volumes in cubic metres. */
  budget: {eroded: number; deposited: number; exported: number; residual: number};
  /** One rainfall event on the final bed, volumes in cubic metres. */
  waterBudget: {rainfall: number; retained: number; exported: number; residual: number};
}

export interface PlanetGeologyWindow extends PlanetDrainage {
  /** Degrees in row-major order. Row zero is at the north of the chart. */
  latitude: Float64Array;
  longitude: Float64Array;
}

export interface PlanetGeology {
  readonly seed: number;
  readonly radius: number;
  readonly seaLevel: number;
  /** Degrees. Latitude in [-90, 90], longitude wraps. */
  sample(lat: number, lon: number): PlanetGeologySample;
  /** Bake an independent local equal-area window with open edges. */
  solve(options?: PlanetGeologyWindowOptions): PlanetGeologyWindow;
}

export function createPlanetGeology(options?: PlanetGeologyOptions): PlanetGeology;
export function solvePlanetDrainage(options: PlanetDrainageOptions): PlanetDrainage;

/** Route one storm without changing the terrain. 3 to 1024 square cells.
 * Inputs and retained water and silt are depths in metres. Totals are m³. */
export function solveSurfaceRunoff(options: {
  elevation:ArrayLike<number>;size:number;spacing:number;rainfall?:number;
}):{
  water:Float64Array;silt:Float64Array;rainfall:number;absorbed:number;ponded:number;
  outflow:number;eroded:number;settled:number;exported:number;
};
