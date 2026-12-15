import {Color} from 'three';

/** SceneV2 colour (hex with or without #, or linear 0..1 triplet) as a Three Color. */
export const toColor=v=>Array.isArray(v)?new Color(...v):new Color(v?.startsWith('#')?v:'#'+(v??'ffffff'));

// The transmission shader takes -log(color). Keep every uploaded channel
// positive even for fully absorbing colours or values that round to zero.
export function attenuationColor(value){
  const c=toColor(value);
  return c.setRGB(Math.max(c.r,1e-8),Math.max(c.g,1e-8),Math.max(c.b,1e-8));
}
