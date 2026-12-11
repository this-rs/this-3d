// Example host policy, not world state or a renderer feature.
const fields=['instances','decodedBytes','texturePixels'];
const zero=()=>({instances:0,decodedBytes:0,texturePixels:0});
const sum=(left,right)=>Object.fromEntries(fields.map(key=>[key,left[key]+right[key]]));
const fits=(charge,budget)=>fields.every(key=>charge[key]<=budget[key]);
const valid=value=>fields.every(key=>Number.isSafeInteger(value?.[key])&&value[key]>=0);

export function createResidency({groups,budget,range,load}){
  if(!Array.isArray(groups)||!groups.length||groups.length>64||!valid(budget)||
     !Number.isFinite(range)||range<0||typeof load!=='function')throw new Error('Invalid residency policy');
  const ids=new Set();
  const catalog=groups.map(({id,x,charge})=>{
    if(typeof id!=='string'||!id||ids.has(id)||!Number.isFinite(x)||!valid(charge)||!charge.instances)
      throw new Error('Invalid residency group');
    ids.add(id);return {id,x,charge:{...charge}};
  });
  const limits={...budget},resident=new Map();
  let reserved=zero(),busy=false,closed=false,peak=zero();
  const residentCharge=()=>[...resident.values()].reduce((acc,r)=>sum(acc,r.charge),zero());
  const read=()=>({
    ids:[...resident.keys()].sort(),resident:residentCharge(),reserved:{...reserved},peak:{...peak},
  });
  function mark(trace,kind,id){
    const charged=sum(residentCharge(),reserved);
    if(!fits(charged,limits))throw new Error('Residency budget exceeded');
    for(const field of fields)peak[field]=Math.max(peak[field],charged[field]);
    trace.push({kind,id,...read()});
  }
  function evict(id,trace){
    const entry=resident.get(id);
    entry.handle.dispose();resident.delete(id);mark(trace,'evict',id);
  }
  return {
    read,
    async move(x){
      if(closed||busy||!Number.isFinite(x))throw new Error('Residency cannot move');
      busy=true;
      const trace=[],selected=[],skipped=[];
      try{
        let charge=zero();
        const candidates=catalog.map(group=>({group,distance:Math.abs(group.x-x)}))
          .filter(row=>row.distance<=range)
          .sort((a,b)=>a.distance-b.distance||(a.group.id<b.group.id?-1:1));
        for(const {group} of candidates){
          const next=sum(charge,group.charge);
          if(!fits(next,limits)){skipped.push(group.id);continue;}
          charge=next;selected.push(group);
        }
        // Ownership transfer is sequential: evict every unwanted group before
        // reserving the full cost of a new one, including during its async load.
        for(const id of resident.keys())if(!selected.some(g=>g.id===id))evict(id,trace);
        for(const group of selected){
          if(resident.has(group.id))continue;
          reserved=group.charge;
          mark(trace,'reserve',group.id);
          try{
            const handle=await load(group.id);
            if(typeof handle?.dispose!=='function')throw new Error('Owned view handle required');
            resident.set(group.id,{charge:group.charge,handle});
          }finally{reserved=zero();}
          mark(trace,'admit',group.id);
        }
        return {x,requested:candidates.map(r=>r.group.id),selected:selected.map(g=>g.id),skipped,trace,...read()};
      }finally{busy=false;}
    },
    close(){
      if(busy)throw new Error('Residency is loading');
      if(closed)return [];
      closed=true;
      const trace=[];
      for(const id of resident.keys())evict(id,trace);
      return trace;
    },
  };
}
