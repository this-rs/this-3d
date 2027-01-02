// A reach in the front chart of the lake, in metres. The same section
// drives the bed, the planting exclusion and the inhabited terraces.
// Keep the arithmetic in sync with src/planet.rs (including Wasm).
import {smooth} from './planet-rings.js';

export function thalweg(z,noise){
  return -552+47*noise(z/149,12.41)+18*noise(z/67,-18.63)+5*noise(z/31,5.47);
}
export function reachWidth(z,noise){
  return 12+5*noise(z/75,2.1)+2*noise(z/19,-6.8)+7*smooth((186-z)/160);
}
export function floodplain(x,z,base,noise){
  if(x<=-790||x>=-314||z<=-40||z>=910)return base;
  const dx=x-thalweg(z,noise);
  const a=Math.abs(dx),weight=smooth((z+40)/142)*smooth((910-z)/170);
  const distance=a-reachWidth(z,noise);
  if(distance>=134)return base;
  const bench=2.3+.0028*z+1.15*noise(z/85,dx/78);
  const bed=-2.7+.0019*z+.25*noise(x/6,z/9);
  // A submerged, low-gradient reach between the two arms of the lake.
  // Leave the short-scale relief in the banks, away from the fairway.
  const gravel=.24*noise(x/5,z/6)+.065*noise(x*.87,z*.89);
  const surface=bed+(bench-bed)*smooth((distance+9)/21)+gravel;
  const toe=48+9*noise(z/86,x/125);
  return base+(surface-base)*(weight*(1-smooth((distance-toe)/(134-toe))));
}
