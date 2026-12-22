// One fixture of the native runner through the public World: the same commands,
// receipts and queries, told in the shape in which the runner tells them.
import {execFileSync} from 'node:child_process';

/** The lists of queries of a fixture, and the call of the World each one is for. */
export const CALLS={rays:'raycast',overlapSpheres:'overlapSphere',overlapBoxes:'overlapBox',overlapCapsules:'overlapCapsule',
  sweepSpheres:'sweepSphere',sweepBoxes:'sweepBox',sweepCapsules:'sweepCapsule',overlaps:'overlap',sweeps:'sweep',sweepsOfAll:'sweepAll'};

/** What the native runner makes of a fixture. */
export const nativeTrace=(runner,fixture)=>JSON.parse(execFileSync(runner,[],{input:JSON.stringify(fixture),encoding:'utf8',maxBuffer:2**28,timeout:60_000}));

/** What the World makes of it. */
export async function worldTrace(createWorld,fixture){
  const {format,ticks,intents=[],origins=[],spawns=[],despawns=[]}=fixture, world=await createWorld(fixture.world,{journalLimit:0}), answers={}, frames=[];
  const lists=Object.entries(CALLS).filter(([list])=>fixture[list]?.length);
  const ask=now=>{for(const [list,call] of lists)for(const {id,tick,...query} of fixture[list].toSorted((a,b)=>a.id<b.id?-1:1)){
    if(tick!==now)continue;
    const told=world[call](query);
    (answers[list]??=[]).push({id,tick,...(told?.hits?{hits:told.hits,truncated:told.truncated}:{hit:told??null})});
  }};
  try{
    ask(0);
    for(let now=0;now<ticks;now++){
      const commands=intents.filter(({tick,ticks:for_=1})=>tick<=now&&now<tick+for_).map(({actor,move,jump})=>({actor,observedAt:now,move,...(jump===undefined?{}:{jump})}));
      const asked=list=>list.filter(({atTick})=>atTick===now), [put]=asked(origins), born=asked(spawns), retired=asked(despawns);
      const {tick,origin,events,despawned,sensorEvents}=world.step(commands,{...(put?{origin:put.origin}:{}),...(born.length?{spawns:born}:{}),...(retired.length?{despawns:retired}:{})});
      const copies=world.admitted().map(({id})=>world.pose(id));
      frames.push({tick,...(origin?{origin}:{}),poses:fixture.world.scene.nodes.map(({id})=>world.pose(id)??null),...(copies.length?{copies}:{}),despawned,...(sensorEvents?.length?{sensorEvents}:{}),...(events.length?{events}:{})});
      ask(tick);
    }
    return {format,frames,...answers};
  }finally{world.dispose();}
}
