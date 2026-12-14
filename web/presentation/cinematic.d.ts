export type CinematicVec3=readonly [number,number,number];
export type CinematicKey=Readonly<{
  /** Integer tick relative to start of the shot, beginning at zero. */
  at:number;
  position:CinematicVec3;
  target:CinematicVec3;
  up?:CinematicVec3;
  /** Vertical perspective FOV in degrees. */
  fov:number;
  /** Interpolation to the next key; default linear. */
  ease?:'linear'|'smooth';
}>;
export type CinematicShot=Readonly<{
  id:string;
  /** Exclusive sequence tick, except the final shot is sampled at duration. */
  end:number;
  fadeIn?:number;
  fadeOut?:number;
  keys:readonly CinematicKey[];
}>;
export type CinematicDocument=Readonly<{version:1;duration:number;shots:readonly CinematicShot[]}>;
export type CinematicFrame={
  shot:string;
  position:[number,number,number];
  /** Unit quaternion [x,y,z,w], camera forward is local -Z. */
  rotation:[number,number,number,number];
  fov:number;
  blackout:number;
};
export function createCinematic(source:unknown):Readonly<{
  duration:number;
  /** Finite ticks in [0,duration], including fractional ticks. Pure random access. */
  sample(tick:number):CinematicFrame;
}>;
