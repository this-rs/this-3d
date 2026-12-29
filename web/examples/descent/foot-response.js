import {createFootLoads} from './foot-loads.js';

// Batch both feet of each solver tick. No stone should test its support
// on a surface that still lacks the other foot's compression.
export function footResponse({tracks,pebbles,trampling,contact,groundAt,surfaceAt,onDeform,deck,walkId,mass,rest=new Map()}){
  const pending=[];
  return createFootLoads({
    groundAt:contact,surfaceAt,mass,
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
      const previous=tracks.revision;
      tracks.update(x,z);
      // The shore solver can now resample both footprints, even if the
      // walker has moved on since this pressure peak.
      if(onDeform&&tracks.revision!==previous){
        for(const load of pending)if(load.depth>0)onDeform(load.x,load.z);
      }
      for(const load of pending){
        pebbles.onLoad(load);
        load.blades=trampling.onLoad(load);
      }
      pending.length=0;
    }
  });
}
