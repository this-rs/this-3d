// Cost of one graph pose and one graph advance for a rig of a given size.
// Shared by the pose-graph test and docs/pose-graph.md. Not part of the published API.
import {GRAPH_FORMAT, admitPoseGraph, advanceGraph, encodeGraphState, initialGraphState, poseOf} from '@this-rs/3d/pose-graph';

const about=(axis,angle)=>{const s=Math.sin(angle/2);return [axis[0]*s,axis[1]*s,axis[2]*s,Math.cos(angle/2)];};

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
 * Median time of one `poseOf` in a steady blend of two clips, of one `poseOf`
 * while that blend fades in from another state, and of one `advanceGraph`.
 */
export function measurePoseGraph({bones,samples=200}){
  const graph=benchGraph(bones), parameters={speed:3};
  let state=initialGraphState(graph);
  const fading=[], steady=[], advance=[];
  const median=list=>list.sort((a,b)=>a-b)[list.length>>1];
  const timed=(list,work)=>{const start=performance.now();const out=work();list.push((performance.now()-start)*1000);return out;};
  // Odd ticks fall between keys, so every bone is interpolated in every clip.
  for(let i=0;i<samples;i++){
    state=timed(advance,()=>advanceGraph(graph,state,parameters));
    timed(fading,()=>poseOf(graph,state,parameters));
  }
  while(state.fade)state=advanceGraph(graph,state,parameters);
  for(let i=0;i<samples;i++){
    state=advanceGraph(graph,state,parameters);
    timed(steady,()=>poseOf(graph,state,parameters));
  }
  return {bones,steadyMicroseconds:median(steady),fadingMicroseconds:median(fading),advanceMicroseconds:median(advance),
    stateCharacters:encodeGraphState(graph,advanceGraph(graph,initialGraphState(graph),parameters)).length};
}
