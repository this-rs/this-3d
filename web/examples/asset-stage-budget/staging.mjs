// Example host ownership policy, not a world field or a renderer feature.
// A target view is intentionally not attached until the host commits it.
export function createStaging({initial,ceiling,estimate,load,measure,replace}){
  let current=initial,prepared=null,reserved=0,busy=false;
  const read=()=>({currentBytes:current?.declaredBytes??0,stagedBytes:prepared?.declaredBytes??0,reserved});
  return {
    read,
    async prepare(source){
      if(!current||busy||prepared)throw new Error('Already staging or closed');
      const declaredBytes=estimate(source);
      if(!Number.isSafeInteger(declaredBytes)||declaredBytes<0||
         current.declaredBytes+declaredBytes>ceiling.decodedBytes)
        throw new RangeError('Overlapping decoded-byte budget exceeded before candidate load');
      busy=true;reserved=declaredBytes;
      let cpuGeometryBytes;
      try{
        const candidate=await load(source);
        try{
          cpuGeometryBytes=measure([current.view,candidate]);
          if(cpuGeometryBytes>ceiling.cpuGeometryBytes)throw new RangeError('Overlapping CPU geometry arrays exceed ceiling');
          prepared={view:candidate,declaredBytes};
        }catch(error){candidate.dispose();throw error;}
      }finally{reserved=0;busy=false;}
      return {cpuGeometryBytes,...read()};
    },
    commit(){
      if(busy||!prepared)throw new Error('No staged candidate');
      const old=current;
      replace(old.view,prepared.view);
      current=prepared;prepared=null;
      old.view.dispose();
      return read();
    },
    close(){
      if(busy)throw new Error('Candidate still loading');
      prepared?.view.dispose();prepared=null;
      current?.view.dispose();current=null;
    },
  };
}
