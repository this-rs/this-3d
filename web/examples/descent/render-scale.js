// The interactive camera can trade pixels for frame time without changing
// the plant population or the time step. Never react to a single compile
// or to a slow input/display clock. With no timer require queue pressure.
export function createRenderScale(){
  const steps=[1,.90,.80,.72];
  let index=0,hot=0,cool=0,next=0,last=-Infinity;
  return {
    get ratio(){return steps[index];},
    sample(now,ms,blocked=false){
      if(now<next)return false;
      if(now-last>1100)hot=cool=0;
      last=now;
      next=now+240;
      const timed=Number.isFinite(ms)&&ms>0;
      hot=(timed?ms>17.5:blocked)?hot+1:0;
      cool=(timed?ms<11:!blocked)?cool+1:0;
      if(hot>=3&&index<steps.length-1)index++;
      else if(cool>=(timed?12:32)&&index>0)index--;
      else return false;
      hot=cool=0;
      // Flush the five-sample timer history before another reallocation.
      next=now+1550;
      return true;
    },
  };
}
