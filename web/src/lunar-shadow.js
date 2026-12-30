// Fraction of the target disc behind the foreground disc. Handle total,
// annular and disjoint discs before dividing by their separation.
export function overlap(r,R,d){
  if(d>=r+R)return 0;
  if(d<=Math.abs(R-r))return Math.min(1,(R/r)**2);
  const x=(d*d+r*r-R*R)/(2*d),y=Math.sqrt(Math.max(0,r*r-x*x));
  const area=r*r*Math.atan2(y,x)+R*R*Math.atan2(y,d-x)-d*y;
  return Math.max(0,Math.min(1,area/(Math.PI*r*r)));
}

// Seen from one point on the Moon. Project both discs onto the plane
// normal to the shadow axis in the same units as its distance to the axis.
export function solarVisibility(offsetKm,earthKm,sunKm){
  return 1-overlap(sunKm,earthKm,offsetKm);
}
