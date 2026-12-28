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

// Wind, vegetation and free waves use real seconds at every altitude.
// Only an immersed walker couples them to the bounded lake simulation.
// A camera invalidation or a missed GPU frame is never a pause.
export function surfaceClock(){
  let time=0,last;
  return {
    get time(){return time;},
    // Recorded sequences supply their own time, including on takeover.
    seek(seconds,now){time=seconds;last=now;},
    advance(now,running,waterStep){
      if(!running){last=undefined;return;}
      if(last===undefined)last=now;
      if(now<=last)return;
      const delta=(now-last)/1000;
      time+=waterStep?waterStep(delta):delta;
      last=now;
    },
  };
}
