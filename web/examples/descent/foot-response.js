import {createFootLoads} from './foot-loads.js';

// Batch both feet of each solver tick. No stone should test its support
// on a surface that still lacks the other foot's compression.
export function footResponse({tracks,pebbles,trampling,contact,groundAt,deck,walkId,mass,rest=new Map()}){
  const pending=[];
  return createFootLoads({
    groundAt:contact,mass,
    onLoad(load){
      if(!load.standing)rest.delete(load.side);
      if(deck?.(load.x,load.z)!=null)return;
      // Relighting and returning from orbit reconstruct the observer.
      // Holding the same stance is not a second compaction cycle.
      const last=rest.get(load.side);
      if(load.standing&&last&&Math.hypot(load.x-last.x,load.z-last.z)<.018&&
         last.wetsuit===load.wetsuit&&load.force<=last.force*1.01){
        load.blades=trampling.onLoad({...load,...last.bearing});
        return;
      }
      const bearing=tracks.onLoad({...load,step:walkId+'/'+load.step});
      if(load.standing)rest.set(load.side,{x:load.x,z:load.z,wetsuit:load.wetsuit,force:load.force,bearing});
      Object.assign(load,bearing,{groundAt});
      pending.push(load);
    },
    onHold(load,elapsed){load.blades?.holdUntil(elapsed);},
    refresh(x,z){
      if(!pending.length)return;
      tracks.update(x,z);
      for(const load of pending){
        pebbles.onLoad(load);
        load.blades=trampling.onLoad(load);
      }
      pending.length=0;
    }
  });
}
