// One atmospheric timeline per player, across cameras and destinations.
// Integrate on rate changes, not on render frames. Background tabs, slow
// frames and pauses of the flight must not change the path of a front.
export function weatherClock(start){
  let anchor=start,seconds=0,rate=1;
  const at=now=>seconds+Math.max(0,now-anchor)*rate/1000;
  return {
    at,
    get running(){return rate>0;},
    setRate(next,now){
      if(!Number.isFinite(next)||next<0)throw RangeError('Invalid weather rate');
      seconds=at(now);
      anchor=Math.max(anchor,now);
      rate=next;
    },
  };
}
