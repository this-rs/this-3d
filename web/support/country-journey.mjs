// A ball driven across the open country at the speed of a train, a walker who
// sets out with it, and the ground laid before them as they go. Not part of
// the published API.
import {createCellStreams} from './cell-publication.js';
import {decodeTile,groundBytes,tileMesh} from './cell-tiles.js';
import {SIZE,changedAt,documentOf,groundOf,heightAt,nameOf,tileFile} from './country-fixture.mjs';

const flush=()=>new Promise(resolve=>setImmediate(resolve));
/** Files made when they are first asked for, and kept. `options` may be another for each cell. */
export const createLibrary=options=>{
  const held=new Map(), of=typeof options==='function'?options:()=>options;
  return Object.assign((cell,level,revision=0)=>{const name=nameOf(cell,level,revision);if(!held.has(name))held.set(name,tileFile(cell,level,revision?{...of(cell),height:changedAt(cell,revision)}:of(cell)));return held.get(name);},{held});
};
export const START=[10,0,0], SPEED=32;
export const journeyDocument=()=>documentOf([{id:'rover',position:[START[0],heightAt(START[0],START[2])+.7,START[2]],radius:.6,mode:'dynamic',shape:{kind:'sphere',radius:.6},friction:.9}],
  [{id:'walker',position:[0,heightAt(0,4)+.4,4],speed:6}]);
/** Where the road is at x, and which way the ball is pushed: towards a point of it a second ahead, at its speed. */
const road=x=>60*Math.sin(x/210);
export function createDriver(world){
  let before;
  return {drive(){
    const origin=world.origin??[0,0,0], here=world.pose('rover').position.map((v,k)=>v+origin[k]), speed=before?here.map((v,k)=>(v-before[k])*60):[0,0,0];
    before=here;
    const foot=world.pose('walker').position.map((v,k)=>v+origin[k]), ahead=here[0]+SPEED, way=[ahead-here[0],road(ahead)-here[2]], long=Math.hypot(...way), push=k=>Math.max(-60,Math.min(60,4*(way[k/2]/long*SPEED-speed[k])));
    return {here,foot,wrenches:[{body:'rover',atTick:world.tick,force:[push(0),0,push(2)]}],commands:[world.actor('walker').intent([.8,.55*Math.sin(world.tick/90)],world.tick)]};
  }};
}
/**
 * The journey, tick by tick. `ground` and `view` are the profiles of the two
 * streams, `latency` and `viewLatency` how many ticks a file takes: a request
 * is answered exactly then, whatever the machine does. `changes` are cells whose
 * source is another from a tick on. `each` sees every tick.
 */
export async function journey(world,{ticks,library=createLibrary(),ground={loadRadius:2,keepRadius:3,maxResident:60,maxLoading:10},view,latency=12,viewLatency=latency,beyond=256,changes=[],each=()=>{},corrupt=()=>false}){
  const waiting=[], held={ground:0,view:0};
  let tick=0;
  const later=(cell,context,delay,make)=>new Promise((resolve,reject)=>waiting.push({at:tick+delay,cell,run(){try{resolve(make());}catch(error){reject(error);}}}));
  const streams=createCellStreams({cellSize:SIZE,recentre:{beyond},
    ground:{...ground,prepare:(cell,context)=>later(cell,context,latency,()=>{
      if(corrupt(cell))throw new Error('corrupt file');
      const tile=decodeTile(library(cell,0,context.revision));held.ground++;
      return {spawn:groundOf(cell,tile,context.revision),bytes:{ram:groundBytes(tile)},dispose(){held.ground--;}};
    })},
    ...(view?{view:{...view,prepare:(cell,context)=>later(cell,context,viewLatency,()=>{
      const {level=0,revision}=context, mesh=tileMesh(decodeTile(library(cell,level,revision)));held.view++;
      return {visual:{...mesh,level},bytes:{gpu:mesh.positions.byteLength+mesh.normals.byteLength},dispose(){held.view--;}};
    })}}:{})});
  const driver=createDriver(world);
  try{
    for(;tick<ticks;tick++){
      const {here,foot,wrenches,commands}=driver.drive();
      streams.focus([here,foot].map(([x,,z])=>[x,z]));
      for(const {cell} of changes.filter(({atTick})=>atTick===tick))streams.invalidate(cell);
      // Before the first step all that is near is there: nobody is born over nothing.
      for(let round=0;round<(tick?1:40);round++){
        streams.pump();await flush();
        for(const row of waiting.filter(row=>!tick||row.at<=tick)){waiting.splice(waiting.indexOf(row),1);row.run();}
        await flush();
      }
      const told=streams.step(world,commands,{wrenches});
      await each({tick,here,told,streams,commands,wrenches});
    }
    return {streams,held,stats:streams.stats()};
  }finally{for(const row of waiting.splice(0))row.run();}
}
