import {createViscousChannel1D} from '@this-rs/3d/viscous-channel';

// A finite, laminar, fully developed Newtonian film on a rigid inclined plane.
// The upper surface is flat and shear-free, not an evolved free boundary.
// Reflect about y=h: the existing 2h channel has wall velocities zero,
// and its symmetric midpoint has zero derivative, not zero velocity.
export function createInclinedFilm({thickness, kinematicViscosity, slope, gravity=9.81, intervals=24}={}){
  if(!Number.isFinite(thickness)||!Number.isFinite(slope)||Math.abs(slope)>Math.PI/4 ||
    !Number.isFinite(gravity)||gravity<0||gravity>30 ||
    !Number.isInteger(intervals)||intervals<2||intervals>2048)
    throw new RangeError('Inclined film: invalid slope, gravity, thickness or interval count');
  const channel=createViscousChannel1D({gap:thickness*2, kinematicViscosity,
    acceleration:gravity*Math.sin(slope), intervals:2*intervals});
  function state(){
    const {time,spacing,velocity:full}=channel.state();
    const velocity=full.slice(0,intervals+1);
    let sum=.5*(velocity[0]+velocity[intervals]);
    for(let i=1;i<intervals;i++)sum+=velocity[i];
    return {time,spacing,velocity,flowPerWidth:sum*spacing,
      surfaceGradient:(full[intervals+1]-full[intervals-1])/(2*spacing)};
  }
  return {advance:seconds=>channel.advance(seconds),state};
}
