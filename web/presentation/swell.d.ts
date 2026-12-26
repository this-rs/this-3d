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

export interface FoamSample {
  /** Instantaneous production rate on uncovered water, in 1/s. */
  source: number;
  /** Fresh and residual fractions of the same patch. Their sum is at most one. */
  fresh: number;
  residual: number;
}

export interface Swell {
  readonly waves: readonly SwellWave[];
  /** Undisplaced labels x, z in metres and absolute time in seconds.
   * Each argument must be finite, with magnitude at most 10^7.
   */
  sample(x: number, z: number, time: number): SwellSample;
  /** Foam estimate at the same particle labels, units and bounds as sample. */
  foam(x: number, z: number, time: number): FoamSample;
}

export function createSwell(options?: SwellOptions): Swell;

/** Vertical offset in metres for the 5.6 m motorboat at steady speed.
 * Cross-track and aft distances are signed metres from its centre, positive
 * aft, with magnitude at most 10^7. Speed must be in [0, 14] m/s.
 */
export function wakeHeight(crossTrack: number, aft: number, speed: number): number;

/** Piecewise constant speed in m/s. Times in seconds must start at zero and increase. */
export type BoatCourse = readonly {time:number; speed:number}[];

/** Sample the course or, when omitted, use the constant speed in m/s. */
export function cruise(time:number, speed:number, course?:BoatCourse): {speed:number; distance:number};

/** Reusable, row-major RGBA8 map spanning [-8,8] m across and [-4,20] m aft. */
export interface SeaTrail {
  readonly width:number;
  readonly height:number;
  /** Production, fresh foam, submerged bubbles, signed displacement centred on 128. */
  readonly data:Uint8Array;
  /** Overwrite the map at an absolute time and return whether any recent emissions remain. */
  update(time:number, speed:number, course?:BoatCourse):boolean;
}

export function createTrail(high?:boolean):SeaTrail;

/** Signed height correction in metres, added to wakeHeight for a variable course.
 * Grid node (i,j) is at ((i-64)/4,(j-64)/4) metres across and aft. */
export interface WaveRelease {
  readonly width:128;
  readonly height:256;
  readonly data:Float32Array;
  /** Reconstruct at absolute time, returning false for an empty or expired history. */
  update(time:number, course:BoatCourse):boolean;
}

export function createRelease():WaveRelease;
