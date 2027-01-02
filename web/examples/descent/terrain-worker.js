import {preparePlanet} from './planet-kernel.js';
import {terrainJob} from './geography.js';
import {worldFrame} from './world.js';

import {buffers} from './worker-buffers.js';
export {buffers};

export function install(run){
  self.onmessage=async({data:{job,lat,lon,generation,sun,port,stand}})=>{
    try{
      await preparePlanet();
      const payload=await run(job,worldFrame(lat,lon,generation),sun,port,{transfer:true},stand);
      self.postMessage({payload},Array.from(buffers(payload)));
    }catch(error){self.postMessage({error:String(error?.stack??error)});}
  };
}

// A source checkout can run the geographic jobs directly in module
// workers without relying on the page's import map.
if(typeof __NADIR_BUNDLE__==='undefined')install(terrainJob);
