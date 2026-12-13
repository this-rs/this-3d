// Host-only publication of one complete render/physics pair. Not an engine API.
export function createReplacement(initial,prepare){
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
        candidate=await prepare(request,tick);
        const stage={base,tick,candidate};
        if(stale(stage))throw new Error('Terrain candidate became stale');
        pending=stage;
      }catch(error){candidate?.dispose();throw error;}
      finally{busy=false;}
    },
    commit(){
      if(busy||!pending)throw new Error('No prepared terrain candidate');
      const stage=pending;
      pending=undefined;
      if(stale(stage)){stage.candidate.dispose();throw new Error('Terrain candidate became stale');}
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
