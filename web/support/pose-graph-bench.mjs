// Cost of one graph pose and one graph advance for a rig of a given size, and
// of what a pose is written into. Shared by the pose-graph test, by
// scripts/pose-cost.mjs and by the page it opens in a browser. Not part of
// the published API.
import {GRAPH_FORMAT, admitPoseGraph, advanceGraph, encodeGraphState, initialGraphState, poseOf} from '@this-rs/3d/pose-graph';

const about=(axis,angle)=>{const s=Math.sin(angle/2);return [axis[0]*s,axis[1]*s,axis[2]*s,Math.cos(angle/2)];};
/**
 * Median microseconds of one `work(k)` over `rounds` rounds. A browser tells the time in steps of up to a tenth of a
 * millisecond, so that a round lasts as many calls as it takes to pass `least` milliseconds.
 */
function median(work,{rounds,least}){
  let calls=1, k=0;
  const round=()=>{const start=performance.now();for(let i=0;i<calls;i++)work(k++);return performance.now()-start;};
  while(round()<least&&calls<1<<16)calls*=2;
  return Array.from({length:rounds},()=>1000*round()/calls).sort((a,b)=>a-b)[rounds>>1];
}

/** A chain of `bones` bones, three looping clips posing every one of them, and a walk/run blend reached by a fade. */
export function benchGraph(bones){
  const names=Array.from({length:bones},(_,i)=>'bone'+i);
  const clip=(length,swing)=>({length,loop:true,keys:[0,.25,.5,.75,1].map(phase=>({tick:Math.round(phase*length),
    pose:Object.fromEntries(names.map((name,i)=>[name,{rotation:about([0,0,1],swing*Math.sin(2*Math.PI*phase+i*.37)),
      ...(i===0&&{position:[0,1+.02*swing*Math.cos(4*Math.PI*phase),0]})}]))}))});
  return admitPoseGraph({format:GRAPH_FORMAT,
    rig:{bones:names.map((name,i)=>({name,...(i>0&&{parent:names[i-1]}),rest:{position:[0,i?-.1:1,0]}}))},
    clips:{idle:clip(48,.05),walk:clip(40,.5),run:clip(24,.9)},
    parameters:{speed:{default:0,min:0,max:8}},
    states:{idle:{clip:'idle'},move:{blend:{parameter:'speed',samples:[{at:1,clip:'walk'},{at:5,clip:'run'}]}}},
    initial:'idle',
    transitions:[{from:'idle',to:'move',ticks:400,when:[{parameter:'speed',above:.5}]},{from:'move',to:'idle',ticks:400,when:[{parameter:'speed',below:.5}]}]});
}

/**
 * Time of one `poseOf` in a steady blend of two clips, of one `poseOf` while
 * that blend fades in from another state, and of one `advanceGraph`.
 */
export function measurePoseGraph({bones,rounds=41,least=2}){
  const graph=benchGraph(bones), parameters={speed:3}, options={rounds,least}, states=[initialGraphState(graph)];
  while(states.length<480)states.push(advanceGraph(graph,states.at(-1),parameters));
  // Odd ticks fall between keys, so every bone is interpolated in every clip.
  const fading=states.slice(1,400).filter(({tick})=>tick%2), steady=states.slice(-60).filter(({tick})=>tick%2), at=(list,k)=>list[k%list.length];
  return {bones,steadyMicroseconds:median(k=>poseOf(graph,at(steady,k),parameters),options),fadingMicroseconds:median(k=>poseOf(graph,at(fading,k),parameters),options),
    advanceMicroseconds:median(k=>advanceGraph(graph,at(states,k),parameters),options),stateCharacters:encodeGraphState(graph,states[1]).length};
}

/**
 * Nanoseconds a bone costs to write into an object that names every bone:
 * an empty one that gets them one by one, and a copy of one that has them.
 * Then into a row of numbers. A pose is one object of that many names.
 */
export function measureNames({bones,rounds=41,least=2}){
  const names=Array.from({length:bones},(_,i)=>'bone'+i), blank=Object.fromEntries(names.map(name=>[name,null])), row=new Float64Array(bones), options={rounds,least};
  let kept=0;
  const each=work=>1000*median(work,options)/bones, out={bones,
    addedNanoseconds:each(k=>{const pose={};for(const name of names)pose[name]=k;kept+=pose.bone0;}),
    copiedNanoseconds:each(k=>{const pose={...blank};for(const name of names)pose[name]=k;kept+=pose.bone0;}),
    rowNanoseconds:each(k=>{for(let i=0;i<bones;i++)row[i]=k+i;kept+=row[0];})};
  if(!Number.isFinite(kept))throw new Error('nothing was kept');
  return out;
}
