// Feed a single resource at a time. A timer limits only the CPU and can
// queue many uploads and program links while a driver is still busy.
// Jobs are ordered by decreasing altitude of first use. A quick seek may
// overtake the queue. Defer that view to a later tick instead of forcing
// Three to compile and upload the rest synchronously in a single draw.
export function flightPreparation(gl,jobs,{request=requestAnimationFrame,cancel=cancelAnimationFrame}={}){
  let pending,firstUse,frame,program,active,closed=false,altitude,target,interrupted,failed;
  // Three octaves of lead time give ~2.5 s in a normal 22 s descent.
  // Leave the landing assets alone during orbital exploration.
  // During a zoom also use the requested destination as a preparation
  // horizon. This advances one job at a time with the same fence policy.
  const due=()=>jobs.length&&(altitude<=jobs[0].before*8||target<=jobs[0].before);
  function stop(){
    if(closed)return;
    closed=true;
    // The synchronous flag can precede the loss event on the canvas.
    if(gl.isContextLost())interrupted=active?.label;
    if(frame!==undefined)cancel(frame);
    if(pending&&!gl.isContextLost())gl.deleteSync(pending);
    if(firstUse&&!gl.isContextLost())gl.deleteSync(firstUse);
    pending=firstUse=frame=program=active=undefined;
    jobs.length=0;
  }
  // On ANGLE a linked program may still need a native pipeline for the
  // actual vertex layout and attachments. Wait for its first real draw
  // before submitting another warm-up. Never stall ordinary frames.
  function drawing(){
    if(!firstUse)return false;
    if(gl.isContextLost()){stop();return false;}
    const status=gl.clientWaitSync(firstUse,0,0);
    if(status===gl.TIMEOUT_EXPIRED)return true;
    if(status!==gl.ALREADY_SIGNALED&&status!==gl.CONDITION_SATISFIED){stop();return false;}
    gl.deleteSync(firstUse);
    firstUse=undefined;
    return false;
  }
  function tick(){
    frame=undefined;
    if(closed||gl.isContextLost())return stop();
    if(drawing()){frame=request(tick);return;}
    if(closed)return;
    if(pending){
      const status=gl.clientWaitSync(pending,0,0);
      if(status===gl.TIMEOUT_EXPIRED){frame=request(tick);return;}
      if(status!==gl.ALREADY_SIGNALED&&status!==gl.CONDITION_SATISFIED)return stop();
      gl.deleteSync(pending);
      pending=undefined;
    }
    try{
      // Three defers LINK_STATUS and uniform/attribute reflection to
      // getUniforms(). Finish that work here, after the parallel link,
      // instead of querying several fresh programs in the same draw.
      if(program){
        if(!program.isReady()){frame=request(tick);return;}
        program.getUniforms();
        if(gl.isContextLost())return stop();
      }
      active?.complete?.();
      program=active=undefined;
      if(!due())return;
      active=jobs.shift();
      program=active.run();
      if(gl.isContextLost())return stop();
      pending=gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0);
      if(!pending)return stop();
      // The globe may be stationary. No scene draw is guaranteed to flush.
      gl.flush();
      frame=request(tick);
    }catch(error){
      // Report asynchronous link failures through the render loop.
      failed=error;
      stop();
    }
  }
  return {
    firstDraw(){
      if(closed||gl.isContextLost())return;
      if(firstUse)gl.deleteSync(firstUse);
      firstUse=gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0);
    },
    waiting(clearance,destination=clearance){
      if(failed)throw failed;
      altitude=clearance;
      target=destination;
      if(drawing())return true;
      if(!closed&&frame===undefined&&due())frame=request(tick);
      const next=active??jobs[0];
      return !!next&&altitude<=next.before;
    },
    stop,get active(){return active?.label??interrupted;},
  };
}
