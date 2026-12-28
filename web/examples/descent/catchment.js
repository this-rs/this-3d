import {createCatchment} from '../../src/catchment.js';
import {surfaceForcing} from './surface-water.js';

// One stationary chart from the landing to the swimming route. The
// one-cell fringe is terrain too, but only accepts outward transfers.
// Never resample beneath the camera or deposit a second copy on a pan.
const size=64,span=64,centerZ=-18,dx=span/size,tick=2;
const fields=['depth','velocityX','velocityZ','ice','snow'];
const dry=Object.freeze(createCatchment({nx:1,nz:1,dx,bed:0,lakeLevel:0}).ledger());

export function localCatchment(height,column){
  const bed=new Float64Array(size*size);
  let grid,rows=0,last,anchor,minutes,balance=dry;

  // During approach, do a strip of terrain, the topology, or one
  // minute of history per call. A direct landing finishes immediately.
  function integrate(t,dt,sunY,staged){
    const {rain=0,snow=0,hail=0,temperature=0,cloudCover=0}=surfaceForcing(column(t));
    if(!grid){
      if(!rain&&!snow&&!hail)return true;
      if(rows<size){
        const end=staged?rows+16:size;
        for(;rows<end;rows++)for(let x=0;x<size;x++){
          bed[rows*size+x]=height((x+.5)*dx-span/2,(rows+.5)*dx-span/2+centerZ);
        }
        if(staged)return false;
      }
      grid=createCatchment({nx:size,nz:size,dx,bed,lakeLevel:0,openEdges:true});
      if(staged)return false;
    }
    // Same shortwave albedos and longwave loss as surface-water.js,
    // with snow cover now determined per cell, before each thaw.
    const short=sunY===undefined?0:860*Math.max(0,sunY)*(1-.84*cloudCover);
    const loss=sunY===undefined?0:52-46*cloudCover;
    grid.advance(dt,{rain,snow,hail,temperature,netRadiation:.45*short-loss,snowRadiation:.18*short-loss});
    return true;
  }
  function update(time,sunY,staged=false){
    const target=Math.floor(time/tick)*tick;
    if(!Number.isSafeInteger(target))throw new RangeError('Invalid catchment clock');
    const seek=last===undefined||time<last||target-anchor>64;
    last=time;
    if(!seek&&!minutes&&anchor===target)return false;
    if(seek){
      // A seek reconstructs four recent minutes, just as the coarse
      // surface receiver does. Bound both the replay and the catch-up.
      grid=undefined;
      anchor=target;
      minutes=4;
    }
    while(minutes){
      if(!integrate(anchor-(minutes-.5)*60,60,sunY,staged))return false;
      minutes--;
      if(staged&&grid&&minutes)return false;
    }
    while(anchor<target){
      if(!integrate(anchor,tick,sunY,staged))return false;
      anchor+=tick;
    }
    const before=balance;
    balance=grid?.ledger()??dry;
    if(!before.volume&&!balance.volume)return false;
    for(const name of fields){
      if(grid)chart[name].set(grid[name]);
      else chart[name].fill(0);
    }
    return true;
  }
  const chart={size,span,centerZ,bed,update,get wet(){return balance.liquid>0;},ledger:()=>({...balance})};
  for(const name of fields)chart[name]=new Float64Array(size*size);
  return chart;
}
