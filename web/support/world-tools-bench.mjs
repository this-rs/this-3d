// Cost of a step and of each kind of capture for a field of resting boxes.
// Shared by the world-tools test and docs/world-tools.md. Not part of the published API.
import {createWorld} from '@this-rs/3d/world';
import {createWorldInspector} from '@this-rs/3d/world-inspect';
import {field} from './world-tools-fixture.mjs';

const median=list=>list.sort((a,b)=>a-b)[list.length>>1];

/** Median wall time in milliseconds of one step and of one capture of each kind, for `bodies` resting boxes. */
export async function measureInspection({bodies,samples=40}){
  const document=field(bodies), world=await createWorld(document);
  try{
    const inspector=createWorldInspector(world,document,{budget:{bytes:16*1024*1024}});
    const timed=work=>{const start=performance.now();const out=work();return [performance.now()-start,out];};
    const cost={step:[],entities:[],contacts:[],resources:[]};
    let bytes=0;
    for(let i=0;i<samples;i++){
      cost.step.push(timed(()=>world.step([]))[0]);
      for(const kind of ['entities','contacts','resources']){
        const [millis,capture]=timed(()=>inspector.capture({[kind]:true}));
        if(capture.status!=='ok')throw new Error(capture.reason);
        cost[kind].push(millis);
        if(kind==='entities')bytes=capture.cost.bytes;
      }
    }
    return {bodies,stepMillis:median(cost.step),entitiesMillis:median(cost.entities),contactsMillis:median(cost.contacts),
      resourcesMillis:median(cost.resources),entitiesBytes:bytes};
  }finally{world.dispose();}
}
