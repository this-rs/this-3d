export type LunarSky={
  /** Local unit vectors in the east, up, south frame. */
  sun:[number,number,number]; moon:[number,number,number];
  /** Synodic phase [0,1), starting at new Moon, and illuminated fraction [0,1]. */
  phase:number; fraction:number; waxing:boolean;
  /** Centre-to-centre distance and apparent radii in radians. */
  positionKm:[number,number,number]; distanceKm:number; moonRadius:number; sunRadius:number;
  /** Fractions of the local Sun and the global Moon in shadow. */
  solarEclipse:number; lunarEclipse:number;
  /** Mean fraction of sunlight reaching the Moon, including the penumbra. */
  lunarTransmission:number;
  /** Relative to an unobscured overhead full Moon at mean lunar and solar distances. */
  moonlight:number;
  /** Equilibrium height in metres and horizontal forcing in m/s². */
  tide:{height:number;east:number;south:number};
};
/** Day >= 1, reference solar hour 0…24. Defaults to the equator at 0° E.
 * Optional basis has east, up and south columns. Solar override is planet-fixed. */
export function lunarSky(day:number,hour:number,basis?:readonly number[],solar?:readonly number[]):LunarSky;
