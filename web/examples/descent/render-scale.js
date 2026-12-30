// How many pixels are drawn of those that the screen has.
//
// A frame of the usual 16:9 has two million at most. A wider screen gets as
// many, and not as few lines as fit in the same width: on 5120 × 1440 that
// is 764 of them, where 540 would be left. rebuild.js makes the rest of
// several frames.
const budget=1920*1080,finest=[5120,2880];
export function frameSize(w,h,density,scale=1){
  const native=Math.min(density,finest[0]/Math.max(w,h),finest[1]/Math.min(w,h));
  const usual=Math.min(1920/Math.max(w,h),1080/Math.min(w,h));
  const wide=9*w>16*h?Math.sqrt(budget/(w*h)):usual;
  const drawn=Math.min(native,Math.min(density,wide)*scale);
  const size=k=>({width:Math.max(1,Math.round(w*k)),height:Math.max(1,Math.round(h*k))});
  return {...size(drawn),shown:size(native),
    // Above this the frames gathered are as good as one drawn in full.
    most:Math.max(1,.75*native/Math.min(density,wide))};
}

// The interactive camera can trade pixels for frame time without changing
// the plant population or the time step. Never react to a single compile
// or to a slow input/display clock. With no timer require queue pressure,
// and do not draw more than the usual frame: nothing says what it costs.
export function createRenderScale(){
  const steps=[2.24,2,1.8,1.6,1.4,1.25,1.12,1,.90,.80,.72,.72],usual=steps.indexOf(1);
  let index=usual,hot=0,cool=0,next=0,last=-Infinity,most=1;
  return {
    get ratio(){return steps[index];},
    // The last thing to give up: to gather takes its time too.
    get gathers(){return index<steps.length-1;},
    set most(value){
      most=value;
      while(index<usual&&steps[index]>most)index++;
    },
    sample(now,ms,blocked=false){
      if(now<next)return false;
      if(now-last>1100)hot=cool=0;
      last=now;
      next=now+240;
      const timed=Number.isFinite(ms)&&ms>0,finer=steps[index-1];
      const open=index>usual||(timed&&finer<=most);
      // What the finer frame would take, by its pixels.
      const after=ms*(finer/steps[index])**2;
      hot=(timed?ms>17.5:blocked)?hot+1:0;
      cool=open&&(timed?after<13.6:!blocked)?cool+1:0;
      if(hot>=3&&index<steps.length-1)index++;
      else if(cool>=(timed?12:32))index--;
      else return false;
      hot=cool=0;
      // Flush the five-sample timer history before another reallocation.
      next=now+1550;
      return true;
    },
  };
}
