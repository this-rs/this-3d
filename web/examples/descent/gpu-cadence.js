// Poll before drawing, submit immediately after drawing, with the same
// monotonic time in ms. A fence confirms execution of preceding commands,
// not display scan-out. The animation loop supplies the normal WebGL flush.
// With maxPending, check busy() after poll and before starting another draw.
export function createGpuCadence(gl,{windowMS=1000,maxPending=Infinity}={}){
  const bounded=maxPending!==Infinity;
  if(bounded&&(!Number.isSafeInteger(maxPending)||maxPending<1))throw RangeError('Invalid pending draw limit');
  const supported=!!(gl?.fenceSync&&gl.clientWaitSync&&gl.deleteSync);
  const pending=[],observations=[];
  let phase,clock,lastDraw,lastMarker,total=0,disposed=false,ready=false;
  function clear(drop){
    if(drop){
      if(pending.length&&!gl.isContextLost?.()){
        for(const {sync} of pending)gl.deleteSync(sync);
      }
      pending.length=0;
    }else{
      // Changing phases or timing windows cannot retire work still on the
      // GPU. Even a return to the same phase starts a fresh measurement.
      for(const draw of pending)draw.measure=false;
    }
    observations.length=total=0;
    phase=clock=lastDraw=undefined;
  }
  function reset(){clear(!bounded);}
  // Keep the last confirmed marker for diagnostics across a GPU reset.
  // Only a new fence can authorize overlapping draws on the restored
  // context. A resize, phase change or timing window is not a GPU reset.
  function interrupt(){ready=false;clear(true);}
  function busy(){return pending.length>=maxPending;}
  function advance(now){
    if(!supported||disposed)return false;
    if(gl.isContextLost?.()){interrupt();return false;}
    if(!Number.isFinite(now)){reset();return false;}
    if(now<clock||now-lastDraw>windowMS)reset();
    clock=now;
    return true;
  }
  function submit(now,nextPhase,marker){
    if(!advance(now)||busy())return false;
    // Measurement-only probes never throttle the benchmark. Discard
    // unreliable statistics rather than stockpiling fences on a stalled GPU.
    if(nextPhase!==phase||(!bounded&&pending.length>=32))reset();
    const sync=gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0);
    if(!sync){interrupt();return false;}
    phase=nextPhase;
    clock=lastDraw=now;
    pending.push({sync,submitted:now,marker,measure:true});
    return true;
  }
  function poll(now){
    if(!advance(now))return 0;
    let completed=0,measured=0,submitted;
    while(pending.length){
      const {sync}=pending[0];
      const state=gl.clientWaitSync(sync,0,0);
      if(state===gl.TIMEOUT_EXPIRED)break;
      if(state!==gl.ALREADY_SIGNALED&&state!==gl.CONDITION_SATISFIED){
        interrupt();
        return completed;
      }
      gl.deleteSync(sync);
      const draw=pending.shift();
      ready=true;
      lastMarker=draw.marker;
      if(draw.measure){submitted=draw.submitted;measured++;}
      completed++;
    }
    if(measured){
      total+=measured;
      if(observations.at(-1)?.time===now)observations.pop();
      observations.push({time:now,submitted,total});
    }
    // Retain one reference observation at the edge of the rolling second.
    while(observations.length>1&&observations[1].time<=now-windowMS)observations.shift();
    return completed;
  }
  function snapshot(requested=phase,start){
    const first=observations[0],last=observations.at(-1);
    if(requested!==phase||observations.length<2||clock-last.time>=windowMS)
      return {frames:0,fps:null,p95MS:null};
    // Include waiting for the next completion. A queue draining in one
    // poll cannot count as faster than submission of the confirmed draws.
    const frames=last.total-first.total;
    const span=Math.max(clock-first.time,last.submitted-first.submitted);
    // Several completions per poll give one observed gap. Their individual
    // timestamps are unknown, so do not invent sub-frame P95 samples.
    const gaps=[];
    // A whole-pass measurement may include the time to its first
    // confirmation. A rolling window has no such start timestamp.
    if(start!==undefined)gaps.push(first.time-start);
    for(let i=1;i<observations.length;i++)gaps.push(observations[i].time-observations[i-1].time);
    gaps.sort((a,b)=>a-b);
    return {frames,fps:1000*frames/span,p95MS:gaps[Math.ceil(.95*gaps.length)-1]};
  }
  function dispose(){
    if(disposed)return;
    disposed=true;
    gl?.canvas?.removeEventListener?.('webglcontextlost',interrupt);
    interrupt();
    lastMarker=undefined;
  }
  if(supported)gl.canvas?.addEventListener?.('webglcontextlost',interrupt);
  return {poll,submit,busy,get pending(){return pending.length;},get ready(){return ready;},
    confirmed:()=>lastMarker,snapshot,reset,dispose};
}
