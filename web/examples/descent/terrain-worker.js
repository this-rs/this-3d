import {preparePlanet} from './planet-kernel.js';
import {terrainJob} from './geography.js';
import {worldFrame} from './world.js';

// Multiple index views, texture mips and attributes can refer to the
// same buffer. Transfer each once and keep the original slice offsets.
export function buffers(value,all=new Set()){
  if(ArrayBuffer.isView(value))all.add(value.buffer);
  else if(value&&typeof value==='object')for(const v of Object.values(value))buffers(v,all);
  return all;
}

export function install(run){
  self.onmessage=async({data:{job,lat,lon,generation,sun,port}})=>{
    try{
      await preparePlanet();
      const payload=await run(job,worldFrame(lat,lon,generation),sun,port,{transfer:true});
      self.postMessage({payload},Array.from(buffers(payload)));
    }catch(error){self.postMessage({error:String(error?.stack??error)});}
  };
}

// A source checkout can run the geographic jobs directly in module
// workers without relying on the page's import map.
if(typeof __NADIR_BUNDLE__==='undefined')install(terrainJob);
