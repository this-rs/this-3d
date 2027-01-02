/** Drag from a tangent chart measured in metres (east, south). The return
 * value (x, up, z) also gives the ray from the centre of the planet. */
export function panLanding(offset:{x?:number,z?:number},input:{
  /** Pixel deltas and viewport height in the same CSS units. */
  dx:number;dy:number;height:number;
  /** Vertical projection scale, i.e. cot(fovY/2). */
  focal:number;
  /** Metres above ground and planetary radius in metres. */
  clearance:number;radius:number;
  /** Radians. Defaults to looking straight down with north at the top. */
  yaw?:number;pitch?:number;
}):{x:number,z:number,up:number};
