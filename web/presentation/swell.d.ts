/** SI units. Direction is measured in radians from +Z towards +X. */
export interface SwellOptions {
  /** Wind speed in m/s, 0 to 30. Default 10. */
  wind?: number;
  /** Default 0.42. */
  direction?: number;
  /** Water depth in m, 0.1 to 11000. Default 80. */
  depth?: number;
  /** Unsigned 32-bit spectrum seed. Default 1. */
  seed?: number;
}

export interface SwellWave {
  /** Horizontal wave vector in radians per metre. */
  readonly kx: number;
  readonly kz: number;
  readonly amplitude: number;
  /** Angular frequency in radians per second. */
  readonly omega: number;
  /** Initial phase in radians. */
  readonly phase: number;
  /** Ratio of horizontal to vertical excursion. */
  readonly steepness: number;
}

export interface SwellSample {
  position: [number, number, number];
  normal: [number, number, number];
  velocity: [number, number, number];
  /** Horizontal area ratio. Values below one indicate compression. */
  jacobian: number;
}

export interface Swell {
  readonly waves: readonly SwellWave[];
  /** Undisplaced labels x, z in metres and absolute time in seconds.
   * Each argument must be finite, with magnitude at most 10^7.
   */
  sample(x: number, z: number, time: number): SwellSample;
}

export function createSwell(options?: SwellOptions): Swell;
