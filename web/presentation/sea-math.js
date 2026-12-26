// Shared arithmetic for no_std swell and wake computations.
const TAU=2*Math.PI;
export function root(x){
  if(x===0)return 0;
  let g=Math.max(1,x);
  for(;;){
    const next=.5*(g+x/g);
    if(next>=g)return g;
    g=next;
  }
}

export function reduce(angle){
  // Subtract whole turns in two exact products before the quarter-turn
  // reduction to keep precision in long sessions.
  if(Math.abs(angle)<=1e5)return angle;
  const turns=Math.trunc(angle/TAU),lo=turns%8192,hiTau=6.2831853069365025;
  return angle-(turns-lo)*hiTau-lo*hiTau-turns*2.430840202602477e-10;
}
