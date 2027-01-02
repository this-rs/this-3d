// Only the wheel (including two-finger scrolling) follows this preference.
// Touch pinch, keyboard controls and the scrubber have their own direction.
export function invertedWheel({userAgentData,platform,userAgent},saved){
  if(saved==='true'||saved==='false')return saved==='true';
  return /^Mac/i.test(userAgentData?.platform||platform||'')||/Macintosh/.test(userAgent);
}

export function wheelTravel({deltaMode,deltaY},height,inverted){
  const scale=deltaMode===1?16:deltaMode===2?height:1;
  return (inverted?-1:1)*deltaY*scale/5500;
}

// Keep the cursor's integrated destination exact. Only the displayed eye
// eases towards it, with a bound on screen travel after a slow GPU frame.
export function stepPan(from,to,elapsed,span,height){
  const x=from?.x??0,z=from?.z??0,dx=to.x-x,dz=to.z-z;
  const distance=Math.hypot(dx,dz);
  const dt=Math.max(0,Math.min(1000/60,elapsed));
  const step=Math.min(span*.009*dt,distance*-Math.expm1(-dt/22));
  if(distance-step<=span*.25/height)return to;
  return {x:x+dx*step/distance,z:z+dz*step/distance};
}

// The path is logarithmic in altitude. At most 0.008 of the journey per
// presented step bounds the magnification change to about 15.5%. At higher
// refresh rates preserve the same travel time. Small gestures still use
// the original 48 ms exponential response.
export function stepZoom(view,zoom,progress,now,goal,tolerance,look,animateHere=false){
  const dt=Math.max(0,Math.min(1000/60,now-zoom.time));
  zoom.time=now;
  const delta=goal-progress;
  const step=Math.min(.00048*dt,Math.abs(delta)*-Math.expm1(-dt/48));
  const next=Math.abs(delta)-step<tolerance?goal:progress+Math.sign(delta)*step;
  // Request the destination early but commit a step only if its own
  // resources are ready. A shader link must not eat the remaining zoom.
  if(!view.waiting(next,goal,look))return next;
  // Keep the last safe altitude alive during a link. The same goal keeps
  // prefetching active. A first-use fence can still block both views.
  if(animateHere&&next!==progress&&!view.waiting(progress,goal,look))return progress;
}
