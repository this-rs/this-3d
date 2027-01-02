// Integrate *deltas* at the current optical scale. Reprojecting the cursor's
// absolute position after a lens/altitude change would move a stationary aim.
// x and z are metres on the host's east/south stereographic chart.
export function panLanding({x=0,z=0},{dx,dy,height,focal,clearance,yaw=0,pitch=-Math.PI/2,radius}){
  if(![x,z,dx,dy,height,focal,clearance,yaw,pitch,radius].every(Number.isFinite)||
     Math.min(height,focal,clearance,radius)<=0)throw new RangeError('Invalid aerial pan');
  const scale=2*clearance/(height*focal);
  const c=Math.cos(yaw),s=Math.sin(yaw);
  // Keep the grab controllable near a horizontal sight line.
  const forward=dy/Math.max(.5,-Math.sin(pitch));
  const east=x-scale*(dx*c+forward*s),south=z-scale*(forward*c-dx*s);
  const length=Math.hypot(east,south);
  if(!Number.isFinite(length))throw new RangeError('Aerial pan outside chart');
  // Stay within the active hemisphere. Rebase on release, before moving
  // on to another chart. Preserve an existing offset while zooming in.
  const limit=Math.min(.65*radius,Math.max(Math.hypot(x,z),1.25*clearance));
  const k=length>limit?limit/length:1;
  const X=east*k,Z=south*k;
  return {x:X,z:Z,up:radius-(X*X+Z*Z)/(4*radius)};
}
