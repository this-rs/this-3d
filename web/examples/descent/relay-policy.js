// The native player never enters this scheduling policy. A slow software
// host should not fill the queue with work nobody asked for.
export function relayFrame({dirty,flight,coasting,animation,weather,ground,software,
  now,deadline,refine,progressive,interaction}){
  if(!dirty&&!coasting&&!flight){
    if(now<deadline)return;
    if(refine)return 'full';
    if((software&&!animation)||(!weather&&!ground))return;
  }
  return progressive&&software&&(interaction||flight||coasting)?'preview':'full';
}

export function relaySize(w,h,dpr,quality){
  const limit=quality==='preview'?480:1920;
  const ratio=Math.min(dpr,limit/Math.max(w,h),1080/Math.min(w,h));
  return {w:Math.max(1,Math.round(w*ratio)),h:Math.max(1,Math.round(h*ratio))};
}

// A wheel, pinch or slider can issue many requests during one readback.
// Never go backwards or show an obsolete stop after a discrete jump.
export function presentFrame(shown,drawn,target,continuous){
  return drawn===target || continuous&&(
    shown<drawn&&drawn<target || shown>drawn&&drawn>target);
}
