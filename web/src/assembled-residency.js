import {assembledLimits,assembledUnits,requireAssembledFootprint} from './assembled-footprint.js';

const pools=new WeakMap();

// An admission concerns assembled objects, not decode-in-flight or a GPU reservation.
// Count object identities, not asset ID/hash: two copies of a GLB generally use two sets.
export function createAssembledSceneResidency(limits){
  const ceiling=assembledLimits(limits);
  const items=Object.fromEntries(assembledUnits.map(key=>[key,new Map()]));
  const totals=Object.fromEntries(assembledUnits.map(key=>[key,0]));
  let views=0;
  const pool=Object.freeze({stats:()=>Object.freeze({views,...totals})});
  pools.set(pool,resources=>{
    const next={...totals};
    for(const key of assembledUnits){
      for(const [item,cost] of resources[key])if(!items[key].has(item))next[key]+=cost;
      if(!Number.isSafeInteger(next[key]))throw new RangeError('Resident assembly footprint overflow: '+key);
    }
    requireAssembledFootprint(next,ceiling,'Resident assembly');
    for(const key of assembledUnits)for(const [item,cost] of resources[key]){
      const entry=items[key].get(item);
      if(entry)entry.owners++;
      else items[key].set(item,{owners:1,cost});
    }
    Object.assign(totals,next);views++;
    return ()=>{
      if(!resources)return;
      for(const key of assembledUnits)for(const item of resources[key].keys()){
        const entry=items[key].get(item);
        if(--entry.owners===0){
          items[key].delete(item);totals[key]-=entry.cost;
        }
      }
      views--;resources=undefined;
    };
  });
  return pool;
}

export function residencyAdmission(handle){
  if(handle===undefined)return undefined;
  const admit=pools.get(handle);
  if(!admit)throw new TypeError('Invalid assembled scene residency handle');
  return admit;
}
