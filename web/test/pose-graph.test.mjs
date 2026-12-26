import test from 'node:test';
import {deepEqual, equal, notDeepEqual, ok, throws} from 'node:assert/strict';
import {AnimationClip, Bone, Group, NumberKeyframeTrack, QuaternionKeyframeTrack, VectorKeyframeTrack} from 'three';
import {GRAPH_FORMAT, MAX_FADE_DEPTH, admitPoseGraph, advanceGraph, decodeGraphState, encodeGraphState, initialGraphState,
  poseOf, replayGraph, resolveRigPose, retargetClip, samplePoseClip} from '@this-rs/3d/pose-graph';
import {bindPose, poseClipFromAnimation} from '@this-rs/3d/pose-three';
import {blendPoses} from '@this-rs/3d/pose-blend';
import {solveTwoBoneIk} from '@this-rs/3d/inverse-kinematics';
import {createAssetAnimator} from '@this-rs/3d/asset-animation';
import {createWorld} from '@this-rs/3d/world';
import {MOTION_STEP} from '@this-rs/3d/motion';
import {measurePoseGraph} from '../support/pose-graph-bench.mjs';

// A planar figure: a two-bone leg and a one-bone arm under the hips. Every
// rotation is about Z, so blending rotations is blending angles and every
// expected position below is written by hand, without the code under test.
const L1=.45, L2=.45, ARM=.6, SHOULDER=.5, HIPS=[0,.9,0];
const z=angle=>[0,0,Math.sin(angle/2),Math.cos(angle/2)];
const rig={bones:[
  {name:'hips',rest:{position:HIPS}},
  {name:'thigh',parent:'hips'},{name:'shin',parent:'thigh',rest:{position:[0,-L1,0]}},{name:'foot',parent:'shin',rest:{position:[0,-L2,0]}},
  {name:'arm',parent:'hips',rest:{position:[0,SHOULDER,0]}},{name:'hand',parent:'arm',rest:{position:[0,-ARM,0]}}]};
// One row per key: tick, hip angle, knee angle, arm angle, root position.
const rows={
  idle:[[0,0,0,0,HIPS]],
  walk:[[0,.5,-.2,-.4,[0,.9,0]],[10,0,-.8,0,[0,.93,0]],[20,-.5,-.2,.4,[0,.9,0]],[30,0,-.8,0,[0,.93,0]],[40,.5,-.2,-.4,[0,.9,0]]],
  run:[[0,.9,-.4,-.8,[0,.92,0]],[6,0,-1.4,0,[0,.98,0]],[12,-.9,-.4,.8,[0,.92,0]],[18,0,-1.4,0,[0,.98,0]],[24,.9,-.4,-.8,[0,.92,0]]],
  jump:[[0,.6,-1.2,.2,[0,.7,0]],[8,-.1,-.1,-1.5,[0,1.2,0]],[20,.2,-.4,0,[0,.9,0]]],
};
const lengths={idle:1,walk:40,run:24,jump:20}, loops={idle:false,walk:true,run:true,jump:false};
const pose=([, hip, knee, arm, root])=>({hips:{position:root},thigh:{rotation:z(hip)},shin:{rotation:z(knee)},arm:{rotation:z(arm)}});
const clipOf=name=>({length:lengths[name],loop:loops[name],keys:rows[name].map(row=>({tick:row[0],pose:pose(row)}))});
const clips=Object.fromEntries(Object.keys(rows).map(name=>[name,clipOf(name)]));

// The oracle: angles and root as plain piecewise-linear functions of the tick.
const lerp=(a,b,w)=>a+(b-a)*w;
const mixRow=(a,b,w)=>[0,lerp(a[1],b[1],w),lerp(a[2],b[2],w),lerp(a[3],b[3],w),a[4].map((v,i)=>lerp(v,b[4][i],w))];
const expected=(name,elapsed)=>{
  const keys=rows[name], local=loops[name]?elapsed%lengths[name]:Math.min(elapsed,lengths[name]);
  let i=keys.length-1;
  while(i>0&&keys[i][0]>local)i--;
  const a=keys[i], b=keys[i+1];
  return !b||a[0]===local?a:mixRow(a,b,(local-a[0])/(b[0]-a[0]));
};
const footOf=([, hip, knee, , root])=>[root[0]+L1*Math.sin(hip)+L2*Math.sin(hip+knee),root[1]-L1*Math.cos(hip)-L2*Math.cos(hip+knee),root[2]];
const handOf=([, , , arm, root])=>[root[0]+ARM*Math.sin(arm),root[1]+SHOULDER-ARM*Math.cos(arm),root[2]];
const close=(a,b,tolerance=1e-12)=>a.length===b.length&&a.every((v,i)=>Math.abs(v-b[i])<=tolerance);
const joints=p=>resolveRigPose(rig,p);
const matches=(p,row,label)=>{
  const world=joints(p);
  ok(close(world.foot.position,footOf(row)),label+': foot '+world.foot.position+' expected '+footOf(row));
  ok(close(world.hand.position,handOf(row)),label+': hand '+world.hand.position+' expected '+handOf(row));
};

const locomotion={format:GRAPH_FORMAT,rig,clips,
  parameters:{speed:{default:0,min:0,max:8},jump:{default:0,min:0,max:1}},
  states:{idle:{clip:'idle'},walk:{clip:'walk'},run:{clip:'run'},jump:{clip:'jump'}},
  initial:'idle',
  transitions:[
    {from:'idle',to:'walk',ticks:10,when:[{parameter:'speed',above:.5}]},
    {from:'idle',to:'run',ticks:10,when:[{parameter:'speed',above:3}]},
    {from:'walk',to:'run',ticks:8,ease:'smooth',when:[{parameter:'speed',above:3}]},
    {from:'walk',to:'idle',ticks:12,when:[{parameter:'speed',below:.5}]},
    {from:'run',to:'walk',ticks:8,when:[{parameter:'speed',below:3}]},
    {from:'walk',to:'jump',ticks:0,when:[{parameter:'jump',above:.5}]},
    {from:'jump',to:'walk',ticks:6,atEnd:true},
  ]};
const run=(graph,parametersAt,ticks)=>{
  const states=[initialGraphState(graph)];
  for(let tick=1;tick<=ticks;tick++)states.push(advanceGraph(graph,states.at(-1),parametersAt(tick)));
  return states;
};

test('a clip is exact on its keys, linear between them, and held or looped by whole ticks',()=>{
  for(const row of rows.walk)deepEqual(samplePoseClip(rig,clips.walk,row[0]).pose,pose(row),'key at tick '+row[0]);
  for(const elapsed of [1,7,13,25,39])matches(samplePoseClip(rig,clips.walk,elapsed).pose,expected('walk',elapsed),'walk '+elapsed);
  // Looping is counted in ticks: tick 47 is tick 7 again, bit for bit.
  deepEqual(samplePoseClip(rig,clips.walk,47).pose,samplePoseClip(rig,clips.walk,7).pose);
  deepEqual(samplePoseClip(rig,clips.walk,4000).pose,pose(rows.walk[0]));
  // A clip that does not loop holds its last key.
  deepEqual(samplePoseClip(rig,clips.jump,20).pose,pose(rows.jump[2]));
  deepEqual(samplePoseClip(rig,clips.jump,9000).pose,pose(rows.jump[2]));
  matches(samplePoseClip(rig,clips.jump,14).pose,expected('jump',14),'jump 14');
  // Morph weights ride the same keys and are linear.
  const smile={length:10,keys:[{tick:0,pose:pose(rows.idle[0]),morphs:{smile:0,blink:1}},{tick:10,pose:pose(rows.idle[0]),morphs:{smile:.8,blink:0}}]};
  deepEqual(samplePoseClip(rig,smile,0).morphs,{smile:0,blink:1});
  const half=samplePoseClip(rig,smile,5).morphs;
  ok(Math.abs(half.smile-.4)<1e-15&&Math.abs(half.blink-.5)<1e-15);
  // The result is the caller's: changing it changes no later sample.
  const taken=samplePoseClip(rig,clips.walk,10);
  taken.pose.thigh.rotation[2]=9;
  deepEqual(samplePoseClip(rig,clips.walk,10).pose,pose(rows.walk[1]));
});

test('characters sharing a graph keep independent blends, including after a loop, a seek and a fractional phase',()=>{
  const clip=direction=>({length:256,loop:true,keys:[0,256].map(tick=>({
    tick,pose:{arm:{rotation:z(direction*tick/256),position:[direction*tick,0,0]}},morphs:{smile:tick/256},
  }))});
  const a=clip(1), b=clip(-1), blend={parameter:'weight',samples:[{at:0,clip:'a'},{at:1,clip:'b'}]};
  const graph=admitPoseGraph({format:GRAPH_FORMAT,rig,clips:{a,b},parameters:{weight:{min:0,max:1,default:0}},
    states:{free:{blend},matched:{blend:{...blend,sync:true}}},initial:'free'});
  const start=initialGraphState(graph), at=(tick,weight)=>poseOf(graph,{...start,tick},{weight});
  // More distinct ticks than the sample cache can hold. Seek back and ask for
  // each clip alone after using the first one as the destination of a blend.
  const first=at(3,.25), original=structuredClone(first);
  for(let tick=1;tick<=260;tick++)at(tick,.5);
  deepEqual(first,original);
  for(const tick of [3,67,131,195,259,3]){
    const mixed=at(tick,.25), left=samplePoseClip(rig,a,tick), right=samplePoseClip(rig,b,tick);
    deepEqual(mixed.pose,blendPoses(left.pose,[{pose:right.pose,weight:.25}]));
    mixed.pose.arm.rotation[2]=9;
    mixed.morphs.smile=9;
    for(const [weight,expected] of [[0,left],[1,right]]){
      const {pose,morphs}=at(tick,weight);
      deepEqual({pose,morphs},expected);
    }
  }
  const fractional=poseOf(graph,{...start,state:'matched',phase:3.5/256});
  equal(fractional.pose.arm.position[0],3.5);
  equal(fractional.morphs.smile,3.5/256);
  deepEqual(at(3,.25),original);
});

test('transitions: exact at both ends, the analytic blend in between, document order, a cut and an end of clip',()=>{
  const graph=admitPoseGraph(locomotion);
  const states=run(graph,()=>({speed:1}),30);
  deepEqual(states[0],{graph:graph.signature,tick:0,state:'idle',since:0,fade:null});
  // The transition starts on the first tick its condition holds.
  deepEqual(states[1],{graph:graph.signature,tick:1,state:'walk',since:1,fade:{ticks:10,ease:'linear',from:{state:'idle',since:0,fade:null}}});
  // On its first tick the fade shows the state it leaves, bit for bit; on its last, the state it reaches.
  deepEqual(poseOf(graph,states[1],{speed:1}).pose,pose(rows.idle[0]));
  deepEqual(poseOf(graph,states[11],{speed:1}).pose,samplePoseClip(rig,clips.walk,10).pose);
  equal(states[11].fade,null,'a finished fade is not kept');
  for(let tick=2;tick<=10;tick++){
    const out=poseOf(graph,states[tick],{speed:1});
    matches(out.pose,mixRow(expected('idle',tick),expected('walk',tick-1),(tick-1)/10),'fade at tick '+tick);
    deepEqual(out.transition,{from:'idle',progress:(tick-1)/10});
    equal(out.state,'walk');equal(out.elapsed,tick-1);
  }
  equal(poseOf(graph,states[30],{speed:1}).transition,undefined);
  matches(poseOf(graph,states[30],{speed:1}).pose,expected('walk',29),'walk after the fade');

  // Document order: at speed 5 both idle→walk and idle→run hold; the first listed is taken,
  // and walk→run starts one tick later, nested in the fade still running.
  const fast=run(graph,()=>({speed:5}),14);
  equal(fast[1].state,'walk');
  deepEqual(fast[2],{graph:graph.signature,tick:2,state:'run',since:2,fade:{ticks:8,ease:'smooth',
    from:{state:'walk',since:1,fade:{ticks:10,ease:'linear',from:{state:'idle',since:0,fade:null}}}}});
  for(let tick=2;tick<=9;tick++){
    const t=(tick-2)/8, inner=mixRow(expected('idle',tick),expected('walk',tick-1),(tick-1)/10);
    matches(poseOf(graph,fast[tick],{speed:5}).pose,mixRow(inner,expected('run',tick-2),t*t*(3-2*t)),'nested fade at tick '+tick);
  }
  // When the outer fade ends, everything under it is dropped with it.
  deepEqual(fast[10],{graph:graph.signature,tick:10,state:'run',since:2,fade:null});
  deepEqual(poseOf(graph,fast[10],{speed:5}).pose,samplePoseClip(rig,clips.run,8).pose);

  // A cut, then the end of a clip that does not loop.
  const input=tick=>({speed:1,jump:tick===40?1:0});
  const jumping=run(graph,input,70);
  deepEqual(jumping[40],{graph:graph.signature,tick:40,state:'jump',since:40,fade:null});
  deepEqual(poseOf(graph,jumping[40],input(40)).pose,pose(rows.jump[0]),'a cut shows the first key at once');
  equal(jumping[59].state,'jump');
  deepEqual(jumping[60],{graph:graph.signature,tick:60,state:'walk',since:60,fade:{ticks:6,ease:'linear',from:{state:'jump',since:40,fade:null}}});
  matches(poseOf(graph,jumping[63],input(63)).pose,mixRow(expected('jump',23),expected('walk',3),.5),'leaving the jump');

  // A minimum time in the state, and strict bounds.
  const timed=admitPoseGraph({...locomotion,parameters:{speed:{default:0,min:0,max:8}},states:{idle:{clip:'idle'},walk:{clip:'walk'}},
    transitions:[{from:'idle',to:'walk',ticks:0,afterTicks:30},{from:'walk',to:'idle',ticks:0,when:[{parameter:'speed',above:2},{parameter:'speed',below:4}]}]});
  const waited=run(timed,tick=>({speed:tick<50?2:tick<60?4:3}),70);
  equal(waited[29].state,'idle');equal(waited[30].state,'walk');
  equal(waited[59].state,'walk','2 is not above 2, 4 is not below 4');
  deepEqual([waited[60].state,waited[60].since],['idle',60]);
});

test('transitions that keep interrupting each other never nest deeper than the budget: the next one starts from the pose of its tick, held still',()=>{
  const graph=admitPoseGraph({...locomotion,states:{idle:{clip:'idle'},walk:{clip:'walk'}},
    transitions:[{from:'idle',to:'walk',ticks:100,when:[{parameter:'speed',above:.5}]},{from:'walk',to:'idle',ticks:100,when:[{parameter:'speed',below:.5}]}]});
  const depth=level=>level.fade?.from?1+depth(level.fade.from):level.fade?1:0;
  const input=tick=>({speed:tick%2});
  const states=run(graph,input,140);
  // No transition waits: the state changes on every tick, whatever is still fading.
  states.slice(1).forEach((state,i)=>deepEqual([state.state,state.since],[i%2?'idle':'walk',i+1]));
  deepEqual(states.slice(1,10).map(depth),[1,2,3,4,1,2,3,4,1]);
  equal(Math.max(...states.map(depth)),MAX_FADE_DEPTH);
  // The one that finds four fades nested shows on its first tick the pose there was, bit for bit, and says it has no state to go back to.
  const fifth=states[5], would=advanceGraph(admitPoseGraph({...graph.document,transitions:graph.document.transitions.slice(1)}),{...states[4],graph:admitPoseGraph({...graph.document,transitions:graph.document.transitions.slice(1)}).signature},input(5));
  equal(would.state,'idle','the same graph without that transition stays where it is');
  const kept=admitPoseGraph({...graph.document,transitions:graph.document.transitions.slice(1)});
  deepEqual(poseOf(graph,fifth,input(5)).pose,poseOf(kept,would,input(5)).pose);
  deepEqual(poseOf(graph,fifth,input(5)).transition,{from:null,progress:0});
  for(const state of states){
    deepEqual(decodeGraphState(graph,encodeGraphState(graph,state)),state);
    const out=poseOf(graph,state,input(state.tick)).pose;
    ok(Math.abs(Math.hypot(...out.thigh.rotation)-1)<1e-12);
  }
});

test('one axis and two axes: exact on the samples, the hand-written blend between them, clamped outside',()=>{
  const still=(hip,knee,arm,root=HIPS)=>({length:1,keys:[{tick:0,pose:pose([0,hip,knee,arm,root])}]});
  // clips[j][i] at (xs[i], ys[j]): the hip follows x, the arm follows y, the knee both.
  const xs=[-1,0,2], ys=[-1,1], corner=(i,j)=>[0,.3*xs[i],-.2*(i+1)*(j+1),.5*ys[j],[0,.9+.01*i,0]];
  const grid={format:GRAPH_FORMAT,rig,
    clips:Object.fromEntries(xs.flatMap((_,i)=>ys.map((_,j)=>['c'+i+j,still(...corner(i,j).slice(1))]))),
    parameters:{forward:{default:0,min:-4,max:4},side:{default:0,min:-4,max:4},speed:{default:0,min:0,max:8}},
    states:{move:{grid:{parameters:['forward','side'],xs,ys,clips:ys.map((_,j)=>xs.map((_,i)=>'c'+i+j))}},
      gait:{blend:{parameter:'speed',samples:[{at:0,clip:'c00'},{at:1.5,clip:'c10'},{at:4,clip:'c21'}]}}},
    initial:'move',transitions:[{from:'move',to:'gait',ticks:0,when:[{parameter:'speed',above:7}]}]};
  const graph=admitPoseGraph(grid), start=initialGraphState(graph);
  const at=(forward,side)=>poseOf(graph,start,{forward,side}).pose;
  for(let i=0;i<3;i++)for(let j=0;j<2;j++)deepEqual(at(xs[i],ys[j]),pose(corner(i,j)),'grid sample '+i+','+j);
  const bilinear=(x,y)=>{
    const i=x<0?0:1, wx=(Math.min(2,Math.max(-1,x))-xs[i])/(xs[i+1]-xs[i]), wy=(Math.min(1,Math.max(-1,y))+1)/2;
    return mixRow(mixRow(corner(i,0),corner(i+1,0),wx),mixRow(corner(i,1),corner(i+1,1),wx),wy);
  };
  for(const [x,y] of [[-.5,0],[1,-.25],[.4,.9],[1.9,.1],[-.999,-.999]])matches(at(x,y),bilinear(x,y),'grid at '+x+','+y);
  // Outside the grid the nearest edge answers.
  deepEqual(at(-3,-3),pose(corner(0,0)));deepEqual(at(3.5,2),pose(corner(2,1)));
  matches(at(3.5,0),bilinear(2,0),'clamped along x only');
  // One axis, reached by a cut.
  const gait=advanceGraph(graph,start,{speed:8});
  equal(gait.state,'gait');
  const along=speed=>poseOf(graph,gait,{speed}).pose;
  deepEqual(along(0),pose(corner(0,0)));deepEqual(along(1.5),pose(corner(1,0)));deepEqual(along(4),pose(corner(2,1)));deepEqual(along(8),pose(corner(2,1)));
  matches(along(.75),mixRow(corner(0,0),corner(1,0),.5),'between the first two samples');
  matches(along(3),mixRow(corner(1,0),corner(2,1),.6),'between the last two samples');
  // A parameter is clamped to its declared range, and a missing one takes its default.
  deepEqual(poseOf(graph,start,{forward:99,side:-99}).pose,at(4,-4));
  deepEqual(poseOf(graph,start).pose,at(0,0));
});

test('the graph blends admitted poses without checking them again, and gives the bits of blendPoses',()=>{
  let seed=7;
  const random=()=>(seed=(seed*1664525+1013904223)>>>0)/2**32;
  const turn=()=>{const v=[random()-.5,random()-.5,random()-.5,random()-.5], n=Math.hypot(...v);return v.map(x=>x/n);};
  for(let i=0;i<400;i++){
    // Every fifth pair is one rotation written with both signs, and every seventh nearly the same rotation.
    const first=turn(), second=i%5===0?first.map(v=>-v):i%7===0?turn().map((v,k)=>first[k]+v*1e-9):turn(), n=Math.hypot(...second);
    const a={bone:{rotation:first,position:[random(),random(),random()]}}, b={bone:{rotation:second.map(v=>v/n),position:[random(),random(),random()]}};
    const graph=admitPoseGraph({format:GRAPH_FORMAT,rig:{bones:[{name:'bone'}]},clips:{clip:{length:10,keys:[{tick:0,pose:a},{tick:10,pose:b}]}},states:{only:{clip:'clip'}},initial:'only'});
    const state=run(graph,()=>({}),3).at(-1);
    deepEqual(poseOf(graph,state).pose,blendPoses(a,[{pose:b,weight:.3}]),'pair '+i);
  }
});

test('superposition: a masked layer and an additive layer over the graph, and one rotation whatever the sign of its keys',()=>{
  const graph=admitPoseGraph(locomotion), walking=run(graph,()=>({speed:1}),25).at(-1);
  const base=poseOf(graph,walking,{speed:1}).pose, row=expected('walk',24);
  // A second graph poses the arm only; the host lays it over the first.
  const armOnly=arm=>({arm:{rotation:z(arm)}});
  const upper=admitPoseGraph({format:GRAPH_FORMAT,rig,
    clips:{down:{length:1,keys:[{tick:0,pose:armOnly(0)}]},wave:{length:20,loop:true,keys:[{tick:0,pose:armOnly(2.2)},{tick:10,pose:armOnly(2.8)},{tick:20,pose:armOnly(2.2)}]}},
    states:{down:{clip:'down'},wave:{clip:'wave'}},initial:'down',transitions:[{from:'down',to:'wave',ticks:0,afterTicks:1}]});
  const waving=poseOf(upper,run(upper,()=>({}),6).at(-1)).pose, waveArm=lerp(2.2,2.8,.5);
  const layered=blendPoses(base,[{pose:waving,weight:.8,mask:{arm:1}}]);
  matches(layered,[0,row[1],row[2],lerp(row[3],waveArm,.8),row[4]],'masked layer');
  // Below the mask nothing moved, bit for bit.
  deepEqual([layered.hips,layered.thigh,layered.shin],[base.hips,base.thigh,base.shin]);
  // Masking the track out changes the measured hand by exactly what the layer added.
  const masked=blendPoses(base,[{pose:waving,weight:.8,mask:{arm:0}}]);
  deepEqual(masked,base);
  const moved=Math.hypot(...joints(layered).hand.position.map((v,i)=>v-joints(masked).hand.position[i]));
  ok(Math.abs(moved-2*ARM*Math.sin(Math.abs(lerp(row[3],waveArm,.8)-row[3])/2))<1e-12,'the hand moved by the chord of the added angle: '+moved);
  ok(moved>.5);
  // An additive layer adds its departure from a reference instead of replacing.
  const added=blendPoses(base,[{pose:armOnly(.9),reference:armOnly(.4),weight:.5}]);
  matches(added,[0,row[1],row[2],row[3]+.25,row[4]],'additive layer');
  matches(blendPoses(base,[{pose:armOnly(.4),reference:armOnly(.4)}]),row,'an additive layer equal to its reference adds nothing');
  throws(()=>blendPoses(base,[{pose:armOnly(.9),reference:{arm:{position:[0,0,0]}}}]),/same bones and channels/);
  throws(()=>blendPoses({hips:{position:[0,0,0]}},[{pose:{hips:{rotation:z(1)}},reference:{hips:{rotation:z(0)}}}]),/does not pose/);

  // Keys of alternating sign, played through a transition: the same rotations as with
  // plain keys, and with `previous` the components never jump.
  const turning={length:60,loop:true,keys:Array.from({length:31},(_,i)=>({tick:2*i,pose:pose([0,2*i*.04,-.3,0,HIPS])}))};
  const flip=clip=>({...clip,keys:clip.keys.map((key,i)=>i%2?{...key,pose:{...key.pose,thigh:{rotation:key.pose.thigh.rotation.map(v=>-v)}}}:key)});
  const document=clip=>({...locomotion,clips:{...clips,walk:clip}});
  const plainGraph=admitPoseGraph(document(turning)), flipped=admitPoseGraph(document(flip(turning)));
  const a=run(plainGraph,()=>({speed:1}),90), b=run(flipped,()=>({speed:1}),90);
  let previous, worst=0;
  for(let tick=1;tick<=90;tick++){
    const reference=poseOf(plainGraph,a[tick],{speed:1}).pose, out=poseOf(flipped,b[tick],{speed:1},previous?{previous}:{}).pose;
    ok(close(joints(out).foot.position,joints(reference).foot.position),'same foot at tick '+tick);
    if(previous)worst=Math.max(worst,Math.hypot(...out.thigh.rotation.map((v,i)=>v-previous.thigh.rotation[i])));
    previous=out;
  }
  // The largest step is the loop seam (2.36 rad back to 0 in one tick), never a sign flip of length 2.
  ok(Math.abs(worst-2*Math.sin(2.36/4))<1e-9,'largest step between ticks '+worst);
});

test('a planted foot stays planted through a transition, and an unreachable target is bounded and reported',()=>{
  const graph=admitPoseGraph(locomotion), states=run(graph,()=>({speed:1}),45);
  const planted=[.12,.06,0];
  let worst=0;
  for(let tick=1;tick<=45;tick++){
    const world=joints(poseOf(graph,states[tick],{speed:1}).pose);
    const solved=solveTwoBoneIk({root:world.thigh.position,mid:world.shin.position,tip:world.foot.position,target:planted});
    equal(solved.reached,true,'tick '+tick);
    worst=Math.max(worst,Math.hypot(...solved.tip.map((v,i)=>v-planted[i])));
    ok(Math.abs(Math.hypot(...solved.mid.map((v,i)=>v-world.thigh.position[i]))-L1)<1e-9,'the thigh keeps its length');
    ok(Math.abs(Math.hypot(...solved.tip.map((v,i)=>v-solved.mid[i]))-L2)<1e-9,'the shin keeps its length');
  }
  ok(worst<1e-9,'the foot never left its mark: '+worst);
  // Half weight leaves the foot halfway between the animation and the mark, on the solver's own path.
  const world=joints(poseOf(graph,states[20],{speed:1}).pose);
  const half=solveTwoBoneIk({root:world.thigh.position,mid:world.shin.position,tip:world.foot.position,target:planted,weight:.5});
  ok(Math.hypot(...half.tip.map((v,i)=>v-planted[i]))>1e-3);
  // A mark too far away: the leg straightens toward it and says by how much it misses.
  const far=[1.5,-.3,0], hip=world.thigh.position;
  const missed=solveTwoBoneIk({root:hip,mid:world.shin.position,tip:world.foot.position,target:far});
  const distance=Math.hypot(...far.map((v,i)=>v-hip[i]));
  equal(missed.reached,false);
  ok(Math.abs(missed.residual-(distance-L1-L2))<1e-9,'residual '+missed.residual);
  ok(Math.abs(Math.hypot(...missed.tip.map((v,i)=>v-hip[i]))-(L1+L2))<1e-9,'the leg is no longer than its bones');
});

const course={format:'this.world/1',scene:{version:'2',nodes:[
  {id:'walker',position:[0,0,0],primitive:{kind:'sphere',radius:.35}},
  {id:'wall',position:[2.5,1,0],primitive:{kind:'box',width:1,height:2,depth:4}}]},
  simulation:{actors:[{id:'walker',speed:2}],bodies:[{id:'wall',mode:'fixed',shape:{kind:'box',halfExtents:[.5,1,2]}}]}};
// The walker pushes toward the wall for 130 ticks, then lets go. The graph only
// ever reads the world: its one input is the speed the body really had.
const drive=(world,graph,from,ticks,visual=true)=>{
  const actor=world.actor('walker'), out={receipts:[],poses:[],states:[],journal:[],last:from.last,state:from.state};
  while(world.tick<ticks){
    out.receipts.push(world.step([actor.intent(world.tick<130?[1,0]:[0,0],world.tick)]));
    const x=world.pose('walker').position[0], speed=Math.abs(x-out.last)/MOTION_STEP;
    out.last=x;
    if(!visual)continue;
    out.journal.push({tick:world.tick,parameters:{speed}});
    out.state=advanceGraph(graph,out.state,{speed});
    out.states.push(out.state);
    out.poses.push(poseOf(graph,out.state,{speed}));
  }
  return out;
};

test('after a restore the poses come back from the ticks alone, mid-fade included; a cold replay agrees',async t=>{
  const graph=admitPoseGraph(locomotion);
  const whole=await createWorld(course);t.after(()=>whole.dispose());
  const live=drive(whole,graph,{last:0,state:initialGraphState(graph)},200);
  // The graph followed the body: walking while it moved, idle from the wall on.
  const stateAt=tick=>live.states[tick-1], hit=live.receipts.findIndex(row=>row.events[0].blocked)+1;
  equal(stateAt(1).state,'walk');
  ok(hit>30&&hit<70,'wall at tick '+hit);
  const stopped=live.states.find(state=>state.state==='idle');
  console.log('wall at tick '+hit+', idle from tick '+stopped.tick);
  ok(stopped.tick>=hit&&stopped.tick<=hit+12,'idle from tick '+stopped.tick);
  // It left the walk on the first tick the body covered less than 0.5 m/s, not before.
  equal(stopped.tick,live.journal.find(entry=>entry.tick>1&&entry.parameters.speed<.5).tick);
  deepEqual(live.poses.at(-1).pose,pose(rows.idle[0]));

  // Cut in the middle of the fade to idle: the world checkpoint and the graph's JSON are all that is kept.
  const cut=stopped.tick+5;
  ok(stateAt(cut).fade,'the cut falls inside a fade');
  const first=await createWorld(course);t.after(()=>first.dispose());
  const before=drive(first,graph,{last:0,state:initialGraphState(graph)},cut);
  const kept={world:first.checkpoint(),graph:encodeGraphState(graph,before.state),last:before.last};
  equal(typeof kept.graph,'string');ok(kept.graph.length<400,'the graph state is '+kept.graph.length+' characters');
  const second=await createWorld(course,{snapshot:kept.world});t.after(()=>second.dispose());
  const after=drive(second,graph,{last:kept.last,state:decodeGraphState(graph,kept.graph)},200);
  deepEqual(after.poses,live.poses.slice(cut),'every pose after the restore, bit for bit');
  deepEqual(after.states,live.states.slice(cut));
  deepEqual(after.receipts,live.receipts.slice(cut));
  deepEqual(second.checkpoint(),whole.checkpoint());

  // From tick 0 and the journal of what the body did, with no stored state at all.
  for(const tick of [1,hit,cut,cut+9,200])deepEqual(replayGraph(graph,live.journal,tick),stateAt(tick),'replay to tick '+tick);
  // A journal that lists changes only: moving or not is all these transitions ask.
  const coarse=live.journal.map(entry=>({tick:entry.tick,parameters:{speed:entry.parameters.speed>.5?2:0}}));
  const sparse=coarse.filter((entry,i)=>i===0||entry.parameters.speed!==coarse[i-1].parameters.speed);
  equal(sparse.length,2,'the body started once and stopped once');
  for(const tick of [1,hit,cut,200])deepEqual(replayGraph(graph,sparse,tick),stateAt(tick),'sparse replay to tick '+tick);

  // A state is bound to its graph and to the tick it describes.
  const other=admitPoseGraph({...locomotion,transitions:locomotion.transitions.slice(0,4)});
  throws(()=>decodeGraphState(other,kept.graph),/belongs to another graph/);
  const broken=JSON.parse(kept.graph);
  throws(()=>decodeGraphState(graph,{...broken,state:'crawl'}),/state\.state: unknown state/);
  throws(()=>decodeGraphState(graph,{...broken,tick:broken.tick+40}),/a fade that has ended is not kept/);
  throws(()=>decodeGraphState(graph,{...broken,since:broken.tick+1}),/state\.since/);
  throws(()=>decodeGraphState(graph,{...broken,fade:{...broken.fade,from:{...broken.fade.from,since:broken.since+1}}}),/fade\.from\.since/);
  throws(()=>decodeGraphState(graph,'{'),/not JSON/);
  throws(()=>decodeGraphState(graph,{...broken,extra:1}),/state\.extra: unknown field/);
});

test('changing the animation alone changes no physical receipt and no checkpoint',async t=>{
  const start=graph=>({last:0,state:graph&&initialGraphState(graph)});
  const outcome=async(graph)=>{
    const world=await createWorld(course);t.after(()=>world.dispose());
    const out=drive(world,graph,start(graph),200,!!graph);
    return {receipts:out.receipts,checkpoint:world.checkpoint(),poses:out.poses};
  };
  const none=await outcome(null), usual=await outcome(admitPoseGraph(locomotion));
  // Another animation: other clips, other thresholds, other fades.
  const other=await outcome(admitPoseGraph({...locomotion,clips:{...clips,walk:{...clips.run,length:24},idle:clips.jump},
    transitions:[{from:'idle',to:'walk',ticks:3,when:[{parameter:'speed',above:1.9}]},{from:'walk',to:'idle',ticks:40,ease:'smooth',when:[{parameter:'speed',below:1.9}]}]}));
  notDeepEqual(other.poses.map(sample=>sample.pose),usual.poses.map(sample=>sample.pose));
  deepEqual(usual.receipts,none.receipts);deepEqual(other.receipts,none.receipts);
  deepEqual(usual.checkpoint,none.checkpoint);deepEqual(other.checkpoint,none.checkpoint);
});

test('a clip is carried to a compatible rig by angle; rigs that differ in hierarchy or rest frame are refused',()=>{
  // The same figure, taller: longer bones, higher hips.
  const tall={bones:[{name:'pelvis',rest:{position:[0,1.25,0]}},
    {name:'femur',parent:'pelvis'},{name:'tibia',parent:'femur',rest:{position:[0,-.65,0]}},{name:'sole',parent:'tibia',rest:{position:[0,-.55,0]}},
    {name:'humerus',parent:'pelvis',rest:{position:[0,.7,0]}},{name:'palm',parent:'humerus',rest:{position:[0,-.8,0]}}]};
  const map={hips:'pelvis',thigh:'femur',shin:'tibia',foot:'sole',arm:'humerus',hand:'palm'};
  const travelling={...clips.walk,keys:clips.walk.keys.map((key,i)=>({...key,pose:{...key.pose,hips:{position:[.2*i,key.pose.hips.position[1],0]}}}))};
  const {clip,scale}=retargetClip(travelling,{from:rig,to:tall,map});
  // Default scale: the summed rest offsets of the bones involved (hips, thigh, shin, arm).
  ok(Math.abs(scale-(1.25+.65+.7)/(.9+.45+.5))<1e-15,'scale '+scale);
  for(const elapsed of [0,5,10,17,33]){
    const row=expected('walk',elapsed), world=resolveRigPose(tall,samplePoseClip(tall,clip,elapsed).pose);
    // Angles are kept; the root keeps its departure from rest, scaled.
    const root=[.2*elapsed/10*scale,1.25+(row[4][1]-.9)*scale,0];
    ok(close(world.sole.position,[root[0]+.65*Math.sin(row[1])+.55*Math.sin(row[1]+row[2]),root[1]-.65*Math.cos(row[1])-.55*Math.cos(row[1]+row[2]),0]),'sole at '+elapsed);
    ok(close(world.palm.position,[root[0]+.8*Math.sin(row[3]),root[1]+.7-.8*Math.cos(row[3]),0]),'palm at '+elapsed);
  }
  equal(retargetClip(travelling,{from:rig,to:tall,map,scale:2}).clip.keys[4].pose.pelvis.position[0],1.6);
  // Same names, same rig: nothing changes.
  const same=retargetClip(clips.run,{from:rig,to:rig});
  equal(same.scale,1);deepEqual(same.clip.keys.map(key=>key.pose),clips.run.keys.map(key=>key.pose));
  const edit=(change)=>({bones:tall.bones.map(bone=>({...bone,...change(bone)}))});
  throws(()=>retargetClip(travelling,{from:rig,to:edit(bone=>bone.name==='tibia'?{parent:'pelvis'}:{}),map}),/map\.shin: its parent is not the counterpart/);
  throws(()=>retargetClip(travelling,{from:rig,to:edit(bone=>bone.name==='femur'?{rest:{rotation:[Math.SQRT1_2,0,0,Math.SQRT1_2]}}:{}),map}),/map\.thigh: rest orientation differs/);
  throws(()=>retargetClip(travelling,{from:rig,to:edit(bone=>bone.name==='pelvis'?{rest:{rotation:z(1),position:bone.rest.position}}:{}),map}),/map\.hips: rest orientation differs/);
  throws(()=>retargetClip(travelling,{from:rig,to:tall,map:{...map,arm:undefined,thigh:'femur'}}),RangeError);
  const {arm:_, ...withoutArm}=map;
  throws(()=>retargetClip(travelling,{from:rig,to:tall,map:withoutArm}),/map\.arm: no counterpart/);
  throws(()=>retargetClip(travelling,{from:rig,to:tall,map:{...map,shin:'femur'}}),/map\.shin: expected one distinct bone/);
  throws(()=>retargetClip(travelling,{from:rig,to:tall}),/no counterpart/);
  throws(()=>retargetClip(travelling,{from:rig,to:tall,map,scale:0}),/scale/);
  // A graph poses one rig: a clip that names a foreign bone, or poses other channels, never enters it.
  throws(()=>admitPoseGraph({...locomotion,clips:{...clips,walk:clip}}),/graph\.clips\.walk\.keys\[0\]\.pose\.pelvis: not a bone of this rig/);
  throws(()=>admitPoseGraph({...locomotion,clips:{...clips,run:{length:1,keys:[{tick:0,pose:{arm:{rotation:z(1)}}}]}}}),
    /graph\.states\.run: clip run does not pose the same bones and channels/);
});

test('a Three clip resampled on ticks moves the bones exactly as the asset animator does',async()=>{
  const build=()=>{
    const visual=new Group(), leg=new Bone(), toe=new Bone();
    leg.name='leg';toe.name='toe';leg.position.set(9,0,0);leg.add(toe);visual.add(leg);
    return {visual,leg,toe};
  };
  const walk=new AnimationClip('walk',2,[
    new VectorKeyframeTrack('leg.position',[0,.5,2],[0,0,0, 1,2,0, 4,0,0]),
    new QuaternionKeyframeTrack('leg.quaternion',[0,2],[0,0,0,1, 0,0,1,0]),
    new QuaternionKeyframeTrack('toe.quaternion',[0,1,2],[0,0,0,1, .6,0,0,.8, 0,0,0,1]),
    new VectorKeyframeTrack('leg.scale',[0,2],[1,1,1, 2,2,2]),
    new NumberKeyframeTrack('leg.morphTargetInfluences',[0,2],[0,1]),
  ]);
  const {clip,skipped}=poseClipFromAnimation(walk,{loop:true});
  // Without the object they belong to, the names of the morph targets are not known.
  deepEqual(skipped,['leg.morphTargetInfluences']);
  equal(clip.length,120);equal(clip.keys.length,121);
  const bones={bones:[{name:'leg'},{name:'toe',parent:'leg'}]};
  const theirs=build(), mine=build();
  const animator=createAssetAnimator(theirs.visual,[new AnimationClip('walk',2,walk.tracks.slice(0,4))],{approvedNames:['walk']});
  animator.play('walk',{atTick:0,loop:true});
  const bound=bindPose(mine.visual,['leg','toe']);
  let worst=0;
  for(const tick of [0,1,29,30,31,60,90,119,120,121,150,407]){
    animator.sample(tick);
    bound.apply(samplePoseClip(bones,clip,tick).pose);
    for(const name of ['leg','toe'])worst=Math.max(worst,
      ...mine[name].position.toArray().map((v,i)=>Math.abs(v-theirs[name].position.toArray()[i])),
      ...mine[name].scale.toArray().map((v,i)=>Math.abs(v-theirs[name].scale.toArray()[i])),
      ...mine[name].quaternion.toArray().map((v,i)=>Math.abs(v-theirs[name].quaternion.toArray()[i])));
  }
  ok(worst<1e-12,'largest difference with the asset animator: '+worst);
  deepEqual(bound.read().toe.position,[0,0,0]);
  // A cubic glTF track is carried by sampling it, so it is exact on ticks too.
  const {GLTFLoader}=await import('three/addons/loaders/GLTFLoader.js');
  const bytes=new Float32Array(20);bytes.set([0,1]);bytes[14]=2;
  const gltf={asset:{version:'2.0'},scene:0,scenes:[{nodes:[0]}],nodes:[{name:'root',children:[1]},{name:'hinge'}],
    buffers:[{byteLength:bytes.byteLength}],bufferViews:[{buffer:0,byteOffset:0,byteLength:8},{buffer:0,byteOffset:8,byteLength:72}],
    accessors:[{bufferView:0,componentType:5126,count:2,type:'SCALAR',min:[0],max:[1]},{bufferView:1,componentType:5126,count:6,type:'VEC3'}],
    animations:[{name:'bend',samplers:[{input:0,output:1,interpolation:'CUBICSPLINE'}],channels:[{sampler:0,target:{node:1,path:'translation'}}]}]};
  const raw=Buffer.from(JSON.stringify(gltf)), json=Buffer.alloc(Math.ceil(raw.length/4)*4,0x20);raw.copy(json);
  const glb=Buffer.alloc(28+json.length+bytes.byteLength);
  glb.writeUInt32LE(0x46546c67,0);glb.writeUInt32LE(2,4);glb.writeUInt32LE(glb.length,8);glb.writeUInt32LE(json.length,12);glb.writeUInt32LE(0x4e4f534a,16);
  json.copy(glb,20);glb.writeUInt32LE(bytes.byteLength,20+json.length);glb.writeUInt32LE(0x004e4942,24+json.length);Buffer.from(bytes.buffer).copy(glb,28+json.length);
  const asset=await new GLTFLoader().parseAsync(glb.buffer.slice(glb.byteOffset,glb.byteOffset+glb.byteLength),'');
  const bend=poseClipFromAnimation(asset.animations[0]).clip;
  // Hermite with zero tangents from 0 to 2: 2(3s² − 2s³).
  for(const tick of [0,15,30,45,60])ok(Math.abs(samplePoseClip({bones:[{name:'hinge'}]},bend,tick).pose.hinge.position[0]-2*(3*(tick/60)**2-2*(tick/60)**3))<1e-12,'cubic at tick '+tick);
  // Refusals: a loop that does not close on a tick, nothing to carry, a scene that does not match.
  throws(()=>poseClipFromAnimation(new AnimationClip('odd',.99,walk.tracks.slice(0,1)),{loop:true}),/whole number of ticks/);
  equal(poseClipFromAnimation(new AnimationClip('odd',.99,walk.tracks.slice(0,1))).clip.length,60);
  throws(()=>poseClipFromAnimation(new AnimationClip('morph',2,walk.tracks.slice(4,5))),/no track to carry/);
  throws(()=>poseClipFromAnimation(walk,{ticksPerSecond:0}),RangeError);throws(()=>poseClipFromAnimation(walk,{speed:2}),/unknown option/);
  deepEqual(Object.keys(poseClipFromAnimation(walk,{bones:['toe']}).clip.keys[0].pose),['toe']);
  throws(()=>bindPose(mine.visual,['leg','knee']),/missing bone knee/);
  const twin=new Bone();twin.name='toe';mine.leg.add(twin);
  throws(()=>bindPose(mine.visual,['toe']),/ambiguous bone toe/);
  throws(()=>bound.apply({hip:{rotation:[0,0,0,1]}}),/unbound bone hip/);
  // Named morph weights reach every mesh that has them.
  const face={name:'face',morphTargetDictionary:{smile:1},morphTargetInfluences:[0,0],traverse(){}};
  const head={name:'',traverse(visit){visit(this);visit({name:'jaw',quaternion:{fromArray(){}},position:{fromArray(){}}});visit(face);}};
  bindPose(head,['jaw']).apply({},{smile:.7,frown:1});
  deepEqual(face.morphTargetInfluences,[0,.7]);
});

test('documents that do not hold together are refused with the path of the fault',()=>{
  const edit=change=>{const copy=structuredClone(locomotion);change(copy);return copy;};
  const cases=[
    [d=>{d.format='this.pose-graph/2';},/graph\.format/],
    [d=>{d.extra=1;},/graph\.extra: unknown field/],
    [d=>{d.rig.bones[2].parent='foot';},/graph\.rig\.bones\[2\]\.parent: a parent is listed before/],
    [d=>{d.rig.bones[1].name='hips';},/graph\.rig\.bones\[1\]\.name/],
    [d=>{d.rig.bones[0].rest.rotation=[0,0,0,2];},/rest\.rotation/],
    [d=>{d.clips.walk.keys[1].tick=0;},/graph\.clips\.walk\.keys\[1\]\.tick/],
    [d=>{d.clips.walk.keys[4].tick=41;},/graph\.clips\.walk\.keys\[4\]\.tick/],
    [d=>{d.clips.walk.keys[0].tick=1;},/graph\.clips\.walk\.keys\[0\]\.tick/],
    [d=>{d.clips.walk.length=0;},/graph\.clips\.walk\.length/],
    [d=>{d.clips.walk.keys[2].pose.thigh.rotation=[0,0,.5,.5];},/keys\[2\]\.pose\.thigh\.rotation: expected a unit quaternion/],
    [d=>{d.clips.walk.keys[2].pose.hips.position=[0,NaN,0];},/keys\[2\]\.pose\.hips\.position/],
    [d=>{delete d.clips.walk.keys[2].pose.arm;},/keys\[2\]\.pose: every key of a clip poses the same bones/],
    [d=>{d.clips.walk.keys[2].pose.tail={rotation:[0,0,0,1]};},/pose\.tail: not a bone of this rig/],
    [d=>{d.clips.walk.keys[2].pose.arm={};},/pose\.arm: poses nothing/],
    [d=>{d.clips.walk.keys[2].pose.arm.shear=[1,1,1];},/pose\.arm\.shear: unknown field/],
    [d=>{d.clips.walk.keys[2].pose.arm.scale=[1,1,1];},/keys\[2\]\.pose: every key of a clip poses the same bones and channels/],
    [d=>{d.clips.walk.keys[2].pose.arm.scale=[1,1];},/pose\.arm\.scale: expected a bounded vector/],
    [d=>{d.rig.bones[1].rest={scale:[1,0,1]};},/graph\.rig\.bones\[1\]\.rest\.scale/],
    [d=>{d.clips.walk.keys[2].morphs={smile:.5};},/keys\[2\]\.morphs: every key of a clip weighs the same morphs/],
    [d=>{d.clips.walk.keys[0].morphs={smile:2};},/morphs\.smile/],
    [d=>{d.clips.walk.speed=2;},/graph\.clips\.walk\.speed: unknown field/],
    [d=>{d.clips={};},/graph\.clips: expected at least one clip/],
    [d=>{d.parameters.speed={default:9,min:0,max:8};},/graph\.parameters\.speed/],
    [d=>{d.parameters.speed.max=Infinity;},/graph\.parameters\.speed/],
    [d=>{d.states.walk={clip:'stroll'};},/graph\.states\.walk\.clip: unknown clip/],
    [d=>{d.states.walk={clip:'walk',blend:{parameter:'speed',samples:[]}};},/graph\.states\.walk: expected exactly one/],
    [d=>{d.states.walk={blend:{parameter:'pace',samples:[{at:0,clip:'idle'},{at:1,clip:'walk'}]}};},/blend\.parameter: unknown parameter/],
    [d=>{d.states.walk={blend:{parameter:'speed',samples:[{at:1,clip:'idle'},{at:1,clip:'walk'}]}};},/blend\.samples: expected 2 to 32 strictly increasing/],
    [d=>{d.states.walk={blend:{parameter:'speed',samples:[{at:0,clip:'idle'}]}};},/blend\.samples/],
    [d=>{d.states.walk={grid:{parameters:['speed','speed'],xs:[0,1],ys:[0,1],clips:[['idle','walk'],['walk','run']]}};},/grid\.parameters: expected two distinct/],
    [d=>{d.states.walk={grid:{parameters:['speed','jump'],xs:[0,1],ys:[0,1],clips:[['idle','walk']]}};},/grid\.clips: expected one row per y/],
    [d=>{d.states.walk={grid:{parameters:['speed','jump'],xs:[0,1],ys:[0,1],clips:[['idle','walk'],['walk','sprint']]}};},/grid\.clips\[1\]\[1\]: unknown clip/],
    [d=>{d.initial='crawl';},/graph\.initial: unknown state/],
    [d=>{d.transitions[0].to='crawl';},/graph\.transitions\[0\]\.to: unknown state/],
    [d=>{d.transitions[0].to='idle';},/graph\.transitions\[0\]\.to: a transition leaves its state/],
    [d=>{d.transitions[0].ticks=-1;},/graph\.transitions\[0\]\.ticks/],
    [d=>{d.transitions[0].ticks=2.5;},/graph\.transitions\[0\]\.ticks/],
    [d=>{d.transitions[0].ease='bounce';},/graph\.transitions\[0\]\.ease/],
    [d=>{d.transitions[0].when=[];},/graph\.transitions\[0\]: a transition needs a condition/],
    [d=>{d.transitions[0].when=[{parameter:'speed',above:1,below:2}];},/when\[0\]: expected exactly one finite bound/],
    [d=>{d.transitions[0].when=[{parameter:'pace',above:1}];},/when\[0\]\.parameter: unknown parameter/],
    [d=>{d.transitions[0].atEnd=true;d.transitions[0].from='walk';d.transitions[0].to='idle';},/atEnd: only a state playing one clip that does not loop/],
    [d=>{d.transitions[6].atEnd=false;},/graph\.transitions\[6\]\.atEnd/],
    [d=>{d.transitions[0].priority=1;},/graph\.transitions\[0\]\.priority: unknown field/],
  ];
  for(const [change,reason] of cases)throws(()=>admitPoseGraph(edit(change)),error=>error instanceof RangeError&&reason.test(error.message),String(reason));
  // Budgets.
  throws(()=>admitPoseGraph(edit(d=>{d.transitions=Array.from({length:257},()=>d.transitions[0]);})),/at most 256 transitions/);
  throws(()=>admitPoseGraph(edit(d=>{for(let i=0;i<65;i++)d.clips['c'+i]=d.clips.idle;})),/graph\.clips: at most 64 entries/);
  throws(()=>admitPoseGraph(edit(d=>{d.rig.bones=Array.from({length:257},(_,i)=>({name:'b'+i}));})),/expected 1 to 256 bones/);
  // The handle is frozen with every default written out, and only a handle is accepted.
  const graph=admitPoseGraph(locomotion);
  ok(Object.isFrozen(graph)&&Object.isFrozen(graph.document.clips.walk.keys[0].pose.thigh.rotation));
  equal(graph.document.transitions[0].ease,'linear');equal(graph.document.clips.idle.loop,false);
  deepEqual(graph.document.rig.bones[1],{name:'thigh',parent:'hips',rest:{rotation:[0,0,0,1],position:[0,0,0]}});
  equal(admitPoseGraph(structuredClone(locomotion)).signature,graph.signature,'the same document has the same signature');
  ok(admitPoseGraph(edit(d=>{d.transitions[0].ticks=11;})).signature!==graph.signature);
  throws(()=>poseOf(structuredClone(graph),initialGraphState(graph)),/not a graph returned by admitPoseGraph/);
  // Inputs at run time.
  const start=initialGraphState(graph);
  throws(()=>advanceGraph(graph,start,{pace:1}),/parameters\.pace: unknown field/);
  throws(()=>advanceGraph(graph,start,{speed:NaN}),/parameters\.speed/);
  throws(()=>advanceGraph(graph,{...start,tick:1.5}),/state\.tick/);
  throws(()=>poseOf(graph,start,{},{smooth:true}),/options\.smooth/);
  throws(()=>replayGraph(graph,[{tick:0,parameters:{}}],5),/journal\[0\]\.tick/);
  throws(()=>replayGraph(graph,[{tick:3,parameters:{}},{tick:3,parameters:{}}],5),/journal\[1\]\.tick/);
  throws(()=>samplePoseClip(rig,clips.walk,-1),/elapsed/);throws(()=>samplePoseClip(rig,clips.walk,1.5),/elapsed/);
  throws(()=>resolveRigPose(rig,{tail:{rotation:[0,0,0,1]}}),/pose\.tail/);
});

test('cost per rig: one pose and one advance, measured for four rig sizes',()=>{
  const rows=[4,24,64,256].map(bones=>measurePoseGraph({bones,rounds:9,least:1}));
  for(const row of rows){
    ok(Number.isFinite(row.steadyMicroseconds)&&row.steadyMicroseconds>0);
    // An order-of-magnitude ceiling only; the measured figures are in docs/pose-graph.md.
    ok(row.fadingMicroseconds<50_000,'a pose of '+row.bones+' bones took '+row.fadingMicroseconds+' µs');
    ok(row.advanceMicroseconds<5_000,'an advance took '+row.advanceMicroseconds+' µs');
    ok(row.stateCharacters<400);
  }
  // The pose costs more with more bones; the advance does not depend on them.
  ok(rows[3].fadingMicroseconds>rows[0].fadingMicroseconds);
  console.log(rows.map(row=>`${row.bones} bones: steady ${row.steadyMicroseconds.toFixed(1)} µs, fading ${row.fadingMicroseconds.toFixed(1)} µs, advance ${row.advanceMicroseconds.toFixed(1)} µs`).join('\n'));
});
