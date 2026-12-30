type Vector=readonly [number,number,number];
export type Star={
  /** Proper name if known, otherwise the empty string. */
  readonly name:string;
  /** J2000 equatorial unit vector. Axes point to RA 0 h, RA 6 h and north. */
  readonly direction:Vector;
  /** Apparent visual magnitude before atmospheric extinction. */
  readonly magnitude:number;
  /** Linear sRGB normalised by the brightest channel. */
  readonly color:Vector;
};
export type Planet=Star & {
  /** Geocentric distance in astronomical units. */
  readonly distanceAU:number;
  /** Illuminated fraction of the apparent disc, in [0,1]. */
  readonly fraction:number;
  /** Apparent angular radius in radians, excluding rings. */
  readonly radius:number;
};
/** HYG v4.1 stars brighter than V = 6.5, sorted by increasing magnitude. */
export const stars:readonly Star[];
/** Geocentric planets ordered by distance from the Sun, with French names.
 * Day 1 at noon corresponds to J2000. One 365-day game year spans one
 * Julian year. The approximation is intended for use through 2050.
 * Hour 0…24. Day 0 from noon is supported for local day 1 in the east. */
export function planets(day:number,hour:number):Planet[];
/** Column-major equatorial → local rotation. Same day and hour as planets.
 * Basis columns are east, up and south at the observer, default 0° N 0° E.
 * A planet-fixed unit solar direction may override the Sun's hour angle. */
export function equatorialFrame(day:number,hour:number,basis?:ArrayLike<number>,solar?:ArrayLike<number>):number[];
