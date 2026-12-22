import test from 'node:test';
import {deepEqual, equal, ok, throws} from 'node:assert/strict';
import {GRAPH_FORMAT, admitPoseGraph, advanceGraph, decodeGraphState, encodeGraphState, initialGraphState, poseOf, replayGraph,
  resolveRigPose, samplePoseClip} from '@this-rs/3d/pose-graph';
import {blendPoses} from '@this-rs/3d/pose-blend';
import {agrees, applied, dice, halfway, lerp, logarithm, near, placed, product, quaternionOf, transpose, turning, written} from './fixtures/turns.mjs';

const {random,between,direction}=dice(11);
const run=(graph,at,ticks,from=initialGraphState(graph))=>{
  const states=[from];
  while(states.at(-1).tick<ticks){const {events,...parameters}=at(states.at(-1).tick+1);states.push(advanceGraph(graph,states.at(-1),parameters,events));}
  return states;
};

test('three dimensions, by hand: a turn of 3-4-5 about (1, 2, 2) puts a point on whole fractions, and half of it too',()=>{
  // Axis (1,2,2)/3, half its angle has the sine 4/5 and the cosine 3/5. Worked out on paper: x goes to (−31, 208, −80)/225,
  // and halfway there, where the half angle has the tangent 1/2, to (29, 28, −20)/45.
  const rig={bones:[{name:'a'},{name:'b',parent:'a',rest:{position:[1,0,0]}}]}, whole=[4/15,8/15,8/15,3/5];
  const clip={length:10,keys:[{tick:0,pose:{a:{rotation:[0,0,0,1]}}},{tick:10,pose:{a:{rotation:whole}}}]};
  near(resolveRigPose(rig,samplePoseClip(rig,clip,10).pose).b.position,[-31/225,208/225,-80/225],1e-15,'whole');
  near(resolveRigPose(rig,samplePoseClip(rig,clip,5).pose).b.position,[29/45,28/45,-20/45],1e-15,'half');
  near(resolveRigPose(rig,blendPoses({a:{rotation:whole}},[{pose:{a:{rotation:[0,0,0,1]}},weight:.5}])).b.position,[29/45,28/45,-20/45],1e-15,'from the other end');
});

test('three dimensions, by matrices: clips, fades, an added layer and sizes on rigs that turn about every axis',()=>{
  let judged=0;
  for(let trial=0;trial<40;trial++){
    // A tree of seven bones, each resting at an angle of its own.
    const bones=Array.from({length:7},(_,i)=>({name:'b'+i,...(i&&{parent:'b'+Math.floor(random()*i)})})), sized=trial%2===1;
    const rest=bones.map(()=>({axis:direction(),angle:between(-3,3),at:[between(-1,1),between(-1,1),between(-1,1)]}));
    const rig={bones:bones.map((bone,i)=>({...bone,rest:{rotation:written(rest[i].axis,rest[i].angle),position:rest[i].at}}))};
    // Two clips of two keys; between two keys, and between two clips, never more than half a turn: past it the short way is another way.
    const base=bones.map(()=>turning(direction(),between(-3,3))), key=()=>bones.map((_,i)=>{const axis=direction(), angle=between(-.7,.7);return {axis,angle,turn:product(base[i],turning(axis,angle)),at:[between(-1,1),between(-1,1),between(-1,1)],size:sized?between(.5,2):1};});
    const keys=[key(),key(),key(),key()], quat=quaternionOf;
    const pose=rows=>Object.fromEntries(rows.map((row,i)=>['b'+i,{rotation:quat(row.turn),position:row.at,...(sized&&{scale:[row.size,row.size,row.size]})}]));
    const clip=(a,b)=>({length:20,loop:false,keys:[{tick:0,pose:pose(a)},{tick:20,pose:pose(b)}]});
    const mixed=(a,b,t)=>a.map((row,i)=>({turn:halfway(row.turn,b[i].turn,t),at:lerp(row.at,b[i].at,t),size:lerp(row.size,b[i].size,t)}));
    const local=rows=>Object.fromEntries(rows.map((row,i)=>['b'+i,row]));
    const graph=admitPoseGraph({format:GRAPH_FORMAT,rig,clips:{one:clip(keys[0],keys[1]),two:clip(keys[2],keys[3])},states:{one:{clip:'one'},two:{clip:'two'}},initial:'one',transitions:[{from:'one',to:'two',ticks:8,ease:trial%3?'linear':'smooth',afterTicks:5}]});
    const states=run(graph,()=>({}),16);
    for(const tick of [0,3,5,7,11,16]){
      const own=t=>mixed(keys[2],keys[3],t/20), left=mixed(keys[0],keys[1],tick/20), t=(tick-5)/8, w=trial%3?t:t*t*(3-2*t);
      const expected=tick<=5?left:tick>=13?own(tick-5):mixed(left,own(tick-5),w), world=resolveRigPose(rig,poseOf(graph,states[tick]).pose);
      agrees(world,placed(bones,local(expected)),`rig ${trial}, tick ${tick}`,1e-11);
      if(sized)for(const {name} of bones)near(world[name].scale,Array(3).fill(placed(bones,local(expected))[name].size),1e-11,'size of '+name);
      judged++;
    }
    // A layer that adds its departure from a reference, in the frame of each bone.
    const over=key(), from=key(), added=blendPoses(pose(keys[0]),[{pose:pose(over),reference:pose(from),weight:.4}]);
    const sum=keys[0].map((row,i)=>{const {axis,angle}=logarithm(product(transpose(from[i].turn),over[i].turn));return {turn:product(row.turn,turning(axis,.4*angle)),at:row.at.map((v,k)=>v+.4*(over[i].at[k]-from[i].at[k])),size:row.size*(1+.4*(over[i].size/from[i].size-1))};});
    agrees(resolveRigPose(rig,added),placed(bones,local(sum)),`rig ${trial}, added layer`,1e-11);
  }
  equal(judged,240);
});

// --- Gaits. Feet as a runner sees them from the hips: on the ground for half a cycle, going back at a steady pace, then brought
// forward through the air. A body that advances by one stride in half a cycle has the foot of the ground still.
const feet={bones:[{name:'left'},{name:'right'}]};
const step=(stride,phase)=>{const p=phase%1;return p<=.5?[stride/2*(1-4*p),0,0]:[stride/2*(4*p-3),.2*(1-Math.abs(4*p-3)),0];};
const gait=(length,stride)=>({length,loop:true,keys:[0,1,2,3,4].map(k=>({tick:k*length/4,pose:{left:{position:step(stride,k/4)},right:{position:step(stride,k/4+.5)}}}))});
const WALK=[40,1.2], RUN=[24,2];
const gaits=(sync,more={})=>admitPoseGraph({format:GRAPH_FORMAT,rig:feet,clips:{walk:gait(...WALK),run:gait(...RUN)},parameters:{pace:{default:0,min:0,max:1}},
  states:{move:{blend:{parameter:'pace',samples:[{at:0,clip:'walk'},{at:1,clip:'run'}],...(sync&&{sync})}},...more.states},initial:'move',...(more.transitions&&{transitions:more.transitions})});

test('gaits of unlike length blended in phase keep the foot of the ground still; on one count of ticks it slides',()=>{
  const slid={};
  for(const sync of [true,false]){
    const graph=gaits(sync);
    let worst=0;
    for(const pace of [0,.25,.5,.8,1]){
      const states=run(graph,()=>({pace}),400), stride=lerp(WALK[1],RUN[1],pace), cycle=lerp(WALK[0],RUN[0],pace), body=2*stride/cycle;
      let before=poseOf(graph,states[0],{pace}).pose;
      for(let tick=1;tick<=400;tick++){
        const now=poseOf(graph,states[tick],{pace}).pose, phase=tick/cycle, was=(tick-1)/cycle;
        if(sync){
          // The oracle: one runner, whose stride and cycle are between those of the two.
          near(now.left.position,step(stride,phase),1e-10,`pace ${pace}, tick ${tick}`);
          equal(states[tick].phase>=0&&states[tick].phase<1,true);
        }
        for(const [foot,shift] of [['left',0],['right',.5]])if((was+shift)%1<.5&&(phase+shift)%1<=.5&&(phase+shift)%1>(was+shift)%1)
          worst=Math.max(worst,Math.abs(now[foot].position[0]-before[foot].position[0]+body));
        before=now;
      }
    }
    slid[sync]=worst;
  }
  console.log(`foot of the ground, largest slide in a tick: ${slid.true.toExponential(1)} m in phase, ${(100*slid.false).toFixed(1)} cm on one count of ticks`);
  ok(slid.true<1e-11,'in phase '+slid.true);ok(slid.false>.05,'out of phase '+slid.false);

  // The pace changes under way: the phase is the sum of what each tick added, whatever came before, and nothing jumps.
  const graph=gaits(true), pace=tick=>Math.min(1,Math.max(0,(tick-30)/60)), states=run(graph,tick=>({pace:pace(tick)}),160);
  let phase=0, before;
  for(let tick=1;tick<=160;tick++){
    phase+=1/lerp(WALK[0],RUN[0],pace(tick));
    const now=poseOf(graph,states[tick],{pace:pace(tick)}).pose;
    near(now.right.position,step(lerp(WALK[1],RUN[1],pace(tick)),phase+.5),1e-10,'changing pace, tick '+tick);
    if(before)ok(Math.hypot(...now.left.position.map((v,i)=>v-before.left.position[i]))<.2,'no jump at tick '+tick);
    before=now;
  }
  // The phase is in the state: kept as text and read back, or replayed from the journal, the rest is the same bits.
  const kept=encodeGraphState(graph,states[77]);
  deepEqual(run(graph,tick=>({pace:pace(tick)}),160,decodeGraphState(graph,kept)),states.slice(77));
  deepEqual(replayGraph(graph,Array.from({length:160},(_,i)=>({tick:i+1,parameters:{pace:pace(i+1)}})),160),states[160]);
  throws(()=>decodeGraphState(graph,{...JSON.parse(kept),phase:1}),/state\.phase: expected a part of a cycle/);
  throws(()=>decodeGraphState(graph,{...JSON.parse(kept),phase:undefined}),/state\.phase/);

  // Left by a fade, a gait goes on in its own cycle under it.
  const leaving=gaits(true,{states:{stand:{clip:'walk'}},transitions:[{from:'move',to:'stand',ticks:20,afterTicks:33}]}), left=run(leaving,()=>({pace:.5}),45);
  equal(left[45].fade.from.state,'move');
  near([left[45].fade.from.phase],[(45/32)%1],1e-12,'the phase under a fade');
  near(poseOf(leaving,left[45],{pace:.5}).pose.left.position,lerp(step(1.6,45/32),step(...[WALK[1],12/WALK[0]]),12/20),1e-10,'a fade out of a gait');
  throws(()=>admitPoseGraph({...leaving.document,clips:{...leaving.document.clips,run:{...leaving.document.clips.run,loop:false}}}),/graph\.states\.move\.blend\.sync: clip run does not loop/);
});

// --- A figure in a plane, as in pose-graph.test.mjs: one arm whose angle is all there is to know.
const arm={bones:[{name:'arm'},{name:'hand',parent:'arm',rest:{position:[1,0,0]}}]}, z=angle=>[0,0,Math.sin(angle/2),Math.cos(angle/2)];
const swing=(from,to,length,loop=false)=>({length,loop,keys:[{tick:0,pose:{arm:{rotation:z(from)}}},{tick:length,pose:{arm:{rotation:z(to)}}}]});
const angleOf=pose=>2*Math.atan2(pose.arm.rotation[2],pose.arm.rotation[3]);
const fighter={format:GRAPH_FORMAT,rig:arm,clips:{idle:swing(0,0,1),walk:swing(.2,1,40),hit:swing(2,1.5,30)},events:['hit','rest'],
  parameters:{speed:{default:0,min:0,max:10,smooth:5}},states:{idle:{clip:'idle'},walk:{clip:'walk'},hit:{clip:'hit'}},initial:'idle',
  transitions:[{from:'*',to:'hit',ticks:4,when:[{event:'hit'}],restart:true},{from:'idle',to:'walk',ticks:0,when:[{parameter:'speed',above:2}]},{from:'walk',to:'idle',ticks:0,when:[{parameter:'speed',below:2}]},
    {from:'hit',to:'idle',ticks:10,atEnd:true},{from:'*',to:'idle',ticks:0,when:[{event:'rest'}]}]};

test('an event starts a transition from any state, into the state it is in when that is asked, on its tick alone',()=>{
  const graph=admitPoseGraph(fighter), at=(...ticks)=>tick=>({speed:0,...(ticks.includes(tick)&&{events:['hit']})});
  const once=run(graph,at(7),60);
  deepEqual([once[6].state,once[7].state,once[7].since],['idle','hit',7]);
  // Tick 8 has no event: nothing starts again. The clip ends 30 ticks after its start, and the fade back lasts 10.
  deepEqual([once[8].since,once[36].state,once[37].state,once[47].fade],[7,'hit','idle',null]);
  // Hit again while hit: the state begins anew, and fades from itself as it was.
  const twice=run(graph,at(7,20),60), again=twice[22];
  deepEqual([again.state,again.since,again.fade.from.state,again.fade.from.since],['hit',20,'hit',7]);
  near([angleOf(poseOf(graph,again).pose)],[lerp(lerp(2,1.5,15/30),lerp(2,1.5,2/30),2/4)],1e-12,'a blow over the one before');
  // Without `restart` the state it is in is left alone; from elsewhere the same transition still holds.
  const patient=admitPoseGraph({...fighter,transitions:[{from:'*',to:'hit',ticks:4,when:[{event:'hit'}]},...fighter.transitions.slice(1)]}), same=run(patient,at(7,20),30);
  deepEqual([same[7].since,same[20].since],[7,7]);
  // The order of the document decides between two that hold: `rest`, listed last, waits for a tick without a hit.
  const both=run(graph,tick=>({speed:0,events:tick===5?['hit','rest']:tick===6?['rest']:[]}),6);
  deepEqual([both[5].state,both[6].state],['hit','idle']);
  // Any state, walk included.
  deepEqual(run(graph,tick=>({speed:9,events:tick===20?['hit']:[]}),20).slice(-2).map(state=>state.state),['walk','hit']);
  // The journal has events too, each of its tick alone, and parameters that hold.
  deepEqual(replayGraph(graph,[{tick:1,parameters:{speed:0}},{tick:7,events:['hit']},{tick:20,events:['hit']}],60),twice[60]);
  throws(()=>advanceGraph(graph,once[0],{},['jump']),/events\.jump: unknown event/);throws(()=>advanceGraph(graph,once[0],{},'hit'),/events: expected/);
  const refused=(change,reason)=>throws(()=>{const copy=structuredClone(fighter);change(copy);admitPoseGraph(copy);},error=>error instanceof RangeError&&reason.test(error.message),String(reason));
  refused(d=>{d.transitions[0].when=[{event:'jump'}];},/transitions\[0\]\.when\[0\]\.event: unknown event/);
  refused(d=>{d.transitions[1].restart=true;},/transitions\[1\]\.restart/);refused(d=>{d.transitions[0].atEnd=true;},/transitions\[0\]\.atEnd/);
  refused(d=>{d.events=['hit','hit'];},/graph\.events/);refused(d=>{d.states['*']={clip:'idle'};},/graph\.states\.\*/);
  refused(d=>{d.transitions[2].freeze=true;},/transitions\[2\]\.freeze: only a fade/);refused(d=>{d.parameters.speed.smooth=1;},/parameters\.speed\.smooth/);
});

test('a smoothed parameter covers one part in five of what is left on each tick, lands on its goal, and is part of the state',()=>{
  const graph=admitPoseGraph(fighter), goal=tick=>tick<=90?10:4, states=run(graph,tick=>({speed:goal(tick)}),200);
  equal(states[0].smoothed.speed,0);
  for(const tick of [1,2,5,17,40,80])near([states[tick].smoothed.speed],[10*(1-.8**tick)],1e-12,'towards 10, tick '+tick);
  // Past 2 on the second tick: 10·(1 − 0.8) is 2, which is not above 2; then 3.6. That is when the walk starts, not on the first.
  deepEqual([states[1].state,states[2].state],['idle','walk']);
  equal(states[90].smoothed.speed>10-1e-7,true);
  // It lands: once a thousand-millionth of its range away it is there, and stays.
  const landed=states.findIndex(state=>state.tick>90&&state.smoothed.speed===4);
  equal(landed,90+Math.ceil(Math.log(1e-8/(states[90].smoothed.speed-4))/Math.log(.8)));
  equal(states[200].smoothed.speed,4);
  // What poses the figure is the smoothed value, not the one given for that tick.
  const blended=admitPoseGraph({...fighter,clips:{low:swing(0,0,1),high:swing(1,1,1)},states:{lean:{blend:{parameter:'speed',samples:[{at:0,clip:'low'},{at:10,clip:'high'}]}}},initial:'lean',transitions:[],events:[]});
  const leaning=run(blended,()=>({speed:10}),6);
  near([angleOf(poseOf(blended,leaning[6],{speed:0}).pose)],[1-.8**6],1e-12,'leaning');
  const kept=JSON.parse(encodeGraphState(graph,states[30]));
  deepEqual(run(graph,tick=>({speed:goal(tick)}),200,decodeGraphState(graph,JSON.stringify(kept))).at(-1),states[200]);
  throws(()=>decodeGraphState(graph,{...kept,smoothed:{speed:11}}),/state\.smoothed\.speed/);throws(()=>decodeGraphState(graph,{...kept,smoothed:{}}),/state\.smoothed\.speed/);
});

test('a fade may start from the pose of its tick held still, and the state then holds that pose',()=>{
  const document=freeze=>({...fighter,parameters:{speed:{default:0,min:0,max:10}},transitions:[{from:'idle',to:'walk',ticks:0,afterTicks:1},{from:'walk',to:'hit',ticks:12,when:[{event:'hit'}],...(freeze&&{freeze})}]});
  const still=admitPoseGraph(document(true)), going=admitPoseGraph(document(false)), at=tick=>({events:tick===21?['hit']:[]}), a=run(still,at,40), b=run(going,at,40), held=lerp(.2,1,20/40);
  deepEqual(poseOf(still,a[21]).pose,poseOf(going,b[21]).pose,'the first tick is the same');
  for(const tick of [22,25,30,32]){
    const own=lerp(2,1.5,(tick-21)/30), t=(tick-21)/12;
    near([angleOf(poseOf(still,a[tick]).pose)],[lerp(held,own,t)],1e-12,'held still, tick '+tick);
    near([angleOf(poseOf(going,b[tick]).pose)],[lerp(lerp(.2,1,(tick-1)/40),own,t)],1e-12,'going on, tick '+tick);
  }
  deepEqual(poseOf(still,a[25]).transition,{from:null,progress:4/12});equal(a[33].fade,null);
  // It is a pose in the state, in text and back, and it is checked against the graph.
  const text=encodeGraphState(still,a[25]), kept=JSON.parse(text);
  deepEqual(kept.fade,{ticks:12,ease:'linear',frozen:{pose:poseOf(going,b[21]).pose,morphs:{}}});
  deepEqual(run(still,at,40,decodeGraphState(still,text)).at(-1),a[40]);
  const broken=change=>{const copy=structuredClone(kept);change(copy.fade.frozen);return copy;};
  throws(()=>decodeGraphState(still,broken(f=>{f.pose.hand={rotation:[0,0,0,1]};})),/fade\.frozen\.pose: expected the bones and channels of the graph/);
  throws(()=>decodeGraphState(still,broken(f=>{f.pose.arm.rotation=[0,0,0,2];})),/fade\.frozen\.pose\.arm\.rotation/);
  throws(()=>decodeGraphState(still,broken(f=>{f.morphs.smile=1;})),/fade\.frozen\.morphs\.smile/);
});

test('samples anywhere on two axes: a plane is a plane, edges are shared, the outside takes the nearest place of the outline',()=>{
  const space=(points,angle,more={})=>admitPoseGraph({format:GRAPH_FORMAT,rig:arm,clips:Object.fromEntries(points.map((p,i)=>['c'+i,swing(angle(...p,i),angle(...p,i),1)])),
    parameters:{x:{default:0,min:-100,max:100},y:{default:0,min:-100,max:100}},states:{move:{space:{parameters:['x','y'],samples:points.map((at,i)=>({at,clip:'c'+i})),...more}}},initial:'move'});
  const at=(graph,x,y)=>angleOf(poseOf(graph,initialGraphState(graph),{x,y}).pose);
  for(let trial=0;trial<30;trial++){
    const points=Array.from({length:3+trial%12},()=>[between(-5,5),between(-5,5)]), plane=(x,y)=>.1+.12*x-.17*y;
    let graph;
    try{graph=space(points,plane);}catch(error){ok(/too close to one line/.test(error.message),error.message);continue;}
    // Whatever the triangles, a plane laid on the samples is that plane between them.
    const inside=()=>{const parts=points.map(()=>random()**2), sum=parts.reduce((a,b)=>a+b);return [0,1].map(k=>points.reduce((s,p,i)=>s+p[k]*parts[i]/sum,0));};
    for(let k=0;k<20;k++){const [x,y]=inside();near([at(graph,x,y)],[plane(x,y)],1e-12,`trial ${trial}, inside`);}
    points.forEach(([x,y])=>deepEqual(poseOf(graph,initialGraphState(graph),{x,y}).pose,{arm:{rotation:z(plane(x,y))}},'a sample is itself, bit for bit'));
    // Outside: the nearest place of the convex outline, looked for by brute force along every pair of samples.
    for(let k=0;k<5;k++){
      const angle=between(0,2*Math.PI), x=30*Math.cos(angle), y=30*Math.sin(angle);
      let nearest=Infinity, value;
      for(const a of points)for(const b of points){const d=[b[0]-a[0],b[1]-a[1]], n=d[0]**2+d[1]**2, t=n?Math.min(1,Math.max(0,((x-a[0])*d[0]+(y-a[1])*d[1])/n)):0, p=[a[0]+t*d[0],a[1]+t*d[1]], far=Math.hypot(p[0]-x,p[1]-y);if(far<nearest-1e-12){nearest=far;value=plane(...p);}}
      near([at(graph,x,y)],[value],1e-9,`trial ${trial}, outside`);
    }
    // Angles that lie on no plane: still no step anywhere, across edges and across the outline.
    const rough=space(points,(x,y,i)=>Math.sin(3*i));
    for(let k=0;k<200;k++){const p=[between(-6,6),between(-6,6)], q=p.map(v=>v+between(-1e-6,1e-6));ok(Math.abs(at(rough,...p)-at(rough,...q))<1e-3,'a step between '+p+' and '+q);}
  }
  // Four samples in a kite are cut along the short diagonal; on a circle, along either, once.
  const kite=space([[-2,0],[2,0],[0,1],[0,-1]],(x,y,i)=>[1,1,.2,.4][i]);
  near([at(kite,0,0),at(kite,-1,0)],[.3,.65],1e-12,'the kite');
  const square=space([[0,0],[1,0],[0,1],[1,1]],(x,y,i)=>[0,1,1,0][i]), middle=at(square,.5,.5);
  ok(Math.abs(middle)<1e-12||Math.abs(middle-1)<1e-12,'one diagonal of the square: '+middle);
  const refused=(points,reason)=>throws(()=>space(points,()=>0),reason);
  refused([[0,0],[1,1],[2,2]],/space\.samples: the samples are too close to one line/);refused([[0,0],[1,0],[0,1],[1,0]],/too close to one line, or to each other/);
  refused([[0,0],[1,0]],/expected 3 to 32 samples/);refused([[0,0],[1,0],[0,NaN]],/samples\[2\]\.at/);
  // Matched in phase, three gaits are one.
  const three=[[...WALK],[...RUN],[60,.4]], places=[[0,0],[1,0],[0,1]];
  const moving=admitPoseGraph({format:GRAPH_FORMAT,rig:feet,clips:Object.fromEntries(three.map((g,i)=>['g'+i,gait(...g)])),parameters:{x:{default:0,min:-1,max:1},y:{default:0,min:-1,max:1}},
    states:{move:{space:{parameters:['x','y'],samples:places.map((at,i)=>({at,clip:'g'+i})),sync:true}}},initial:'move'});
  const states=run(moving,()=>({x:.3,y:.5}),90), cycle=.2*40+.3*24+.5*60, stride=.2*1.2+.3*2+.5*.4;
  for(const tick of [1,30,61,90])near(poseOf(moving,states[tick],{x:.3,y:.5}).pose.left.position,step(stride,tick/cycle),1e-10,'three gaits, tick '+tick);
});
