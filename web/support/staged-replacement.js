// Publish whole, independently owned generations without disposing the live state on a failed stage.
export function createStagedReplacement(initial,prepare){
  const valid=value=>value!==null&&(typeof value==='object'||typeof value==='function')&&
    typeof value.tick==='function'&&typeof value.dispose==='function';
  if(!valid(initial)||typeof prepare!=='function')throw new TypeError('Expected an owned generation and prepare callback');
  // Identity history is weak: returned retirements belong to the caller.
  const seen=new WeakSet([initial]);
  let current=initial,pending,busy=false;
  const stale=stage=>stage.base!==current||stage.base.tick()!==stage.tick;
  function rollback(){
    if(busy)throw new Error('Candidate still preparing');
    if(!pending)return false;
    const {candidate}=pending;
    pending=undefined;candidate.dispose();return true;
  }
  return {
    active:()=>current,
    async stage(request){
      if(busy||pending||!current)throw new Error('Already staging or closed');
      const base=current,tick=base.tick();
      busy=true;
      let candidate;
      try{
        const next=await prepare(request,tick);
        if(!valid(next))throw new TypeError('Expected an owned generation');
        if(seen.has(next))throw new TypeError('Candidate aliases a previously owned generation');
        seen.add(next);candidate=next;
        const stage={base,tick,candidate};
        if(stale(stage))throw new Error('Replacement candidate became stale');
        pending=stage;
      }catch(error){candidate?.dispose();throw error;}
      finally{busy=false;}
    },
    commit(){
      if(busy||!pending)throw new Error('No prepared terrain candidate');
      const stage=pending;
      pending=undefined;
      try{
        if(stale(stage))throw new Error('Replacement candidate became stale');
      }catch(error){stage.candidate.dispose();throw error;}
      const retired=current;
      current=stage.candidate;
      // Publication cannot fail during old-resource disposal: retirement is
      // explicit and belongs to the caller, outside the atomic pointer switch.
      return retired;
    },
    rollback,
    close(){
      if(busy)throw new Error('Candidate still preparing');
      const live=current;
      current=undefined;
      try{rollback();}finally{live?.dispose();}
    },
  };
}
