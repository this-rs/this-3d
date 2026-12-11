// WebGL 2 EXT_disjoint_timer_query_webgl2. Check availability on a later
// browser frame; never force completion with finish, readPixels, or a
// blocking QUERY_RESULT read. Results are nanoseconds, not CPU wall time.
export function elapsedTimer(gl){
  const ext=gl.getExtension('EXT_disjoint_timer_query_webgl2');
  if(!ext)return {ext:null,counterBits:null};
  const bits=gl.getQuery(ext.TIME_ELAPSED_EXT,ext.QUERY_COUNTER_BITS_EXT);
  return bits>0?{ext,counterBits:bits}:{ext:null,counterBits:bits??null};
}

export async function collectGpuPass(gl,ext,draw,nextFrame,{frames,maxWaitFrames=24,prepare}){
  const queries=new Set(),nanoseconds=[];
  if(!ext)return {status:'unsupported',attempted:0,nanoseconds};
  let attempted=0,invalid=0,unallocated=0,unready=0,interrupted;
  function checkState(){
    if(gl.isContextLost())interrupted='context-lost';
    else if(gl.getParameter(ext.GPU_DISJOINT_EXT))interrupted='disjoint';
    return !interrupted;
  }
  function poll(){
    if(!checkState())return false;
    for(const query of queries){
      if(!gl.getQueryParameter(query,gl.QUERY_RESULT_AVAILABLE))continue;
      const duration=gl.getQueryParameter(query,gl.QUERY_RESULT);
      if(Number.isSafeInteger(duration)&&duration>0)nanoseconds.push(duration);
      else invalid++;
      queries.delete(query);gl.deleteQuery(query);
    }
    // A disjoint noticed while reading any result invalidates the batch.
    return checkState();
  }
  try{
    if(!gl.isContextLost())gl.getParameter(ext.GPU_DISJOINT_EXT); // clear pre-pass state
    for(let i=0;i<frames;i++){
      await nextFrame();
      if(!poll())break;
      prepare?.(i);  // CPU pose sampling stays outside the elapsed query.
      attempted++;
      const query=gl.createQuery();
      if(!query){unallocated++;draw();continue;}
      queries.add(query);
      gl.beginQuery(ext.TIME_ELAPSED_EXT,query);
      try{draw();}finally{gl.endQuery(ext.TIME_ELAPSED_EXT);}
    }
    for(let i=0;!interrupted&&queries.size&&i<maxWaitFrames;i++){
      await nextFrame();
      poll();
    }
    unready=queries.size;
    if(interrupted)nanoseconds.length=0;
    const status=interrupted??(nanoseconds.length===frames?'measured':nanoseconds.length?'partial':'unavailable');
    return {status,attempted,invalid,unallocated,unready,nanoseconds};
  }finally{for(const query of queries)gl.deleteQuery(query);}
}
