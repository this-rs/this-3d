// One corpus of poses, clips and animation graphs through crates/pose and
// through its JavaScript twin. A document must get the same signature and be
// written the same; a graph must be in the same state on every tick, as text;
// what one side refuses the other must refuse, for the same reason. Numbers
// that went through a sine are compared to a tolerance that is measured and
// printed: each side takes that function from its platform.
import {deepEqual, equal, ok} from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {blendPoses, blendSpace1D, rootMotionDelta, sampleRootTrack, slerpRotation, withoutRootMotion} from '../web/presentation/pose-blend.js';
import {admitPoseGraph, advanceGraph, decodeGraphState, encodeGraphState, initialGraphState, poseOf, replayGraph, resolveRigPose, samplePoseClip} from '../web/presentation/pose-graph.js';

const TOLERANCE=1e-12;
let seed=0x2545f491;
const random=()=>{seed^=seed<<13;seed>>>=0;seed^=seed>>>17;seed^=seed<<5;seed>>>=0;return seed/4294967296;};
const between=(a,b)=>a+(b-a)*random(), whole=(a,b)=>Math.floor(between(a,b+1)), one=list=>list[whole(0,list.length-1)], chance=p=>random()<p;
const vector=size=>[between(-size,size),between(-size,size),between(-size,size)];
const rotation=()=>{for(;;){const q=[between(-1,1),between(-1,1),between(-1,1),between(-1,1)], n=Math.hypot(...q);if(n>.1)return q.map(v=>v/n);}};

/** A rig of any shape, and what its clips pose of it. */
function figure(){
  const count=whole(1,9), sized=chance(.3);
  // Names that JavaScript takes for numbers come first in its objects, whatever the order they are given in.
  const names=Array.from({length:count},(_,i)=>chance(.15)?String(whole(0,40)*10+i):one(['hips','arm','leg','a b','é','"q"'])+i);
  const bones=names.map((name,i)=>({name,...(i&&chance(.9)&&{parent:names[whole(0,i-1)]}),...(chance(.8)&&{rest:{...(chance(.7)&&{rotation:rotation()}),...(chance(.7)&&{position:vector(2)}),...(sized&&chance(.5)&&{scale:[between(.5,2),between(.5,2),between(.5,2)]})}})}));
  const posed=names.flatMap(name=>{const channels=['rotation','position',...(sized?['scale']:[])].filter(()=>chance(.6));return channels.length?[[name,channels]]:[];});
  const pose=()=>Object.fromEntries(posed.map(([name,channels])=>[name,Object.fromEntries(channels.map(channel=>[channel,channel==='rotation'?rotation():channel==='scale'?[between(.5,2),between(.5,2),between(.5,2)]:vector(3)]))]));
  return {rig:{bones},pose};
}
function clipOf(pose,loop,length=whole(1,60)){
  const ticks=[0,...Array.from({length:whole(0,5)},()=>whole(1,length))].sort((a,b)=>a-b).filter((tick,i,all)=>!i||tick>all[i-1]), morphs=['smile','blink'].filter(()=>chance(.3));
  return {length,...(loop!==undefined&&{loop}),keys:ticks.map(tick=>({tick,pose:pose(),...(morphs.length&&{morphs:Object.fromEntries(morphs.map(name=>[name,random()]))})}))};
}
const increasing=(count,from,to)=>Array.from({length:count},()=>between(from,to)).sort((a,b)=>a-b);
/** A graph with states of every kind and transitions of every kind, and what a host gives it. */
function graphCase(ticks=140){
  const {rig,pose}=figure(), clips={}, states={}, parameters={}, events=['hit','go','10'].filter(()=>chance(.7));
  for(let i=0;i<5;i++)clips[chance(.1)?String(90-i):'clip'+i]=clipOf(pose,i<3?true:one([undefined,false,true]));
  for(const name of ['speed','side','7'])parameters[name]={default:between(-1,1),min:-3,max:3,...(chance(.4)&&{smooth:whole(2,30)})};
  const ids=Object.keys(clips), loops=ids.filter(id=>clips[id].loop), names=Object.keys(parameters), pick=sync=>one(sync?loops:ids);
  for(let i=0;i<whole(2,6);i++){
    const sync=chance(.5), more=sync?{sync:true}:chance(.2)?{sync:false}:{}, [x,y]=chance(.5)?[names[0],names[1]]:[names[2],names[0]], kind=whole(0,3);
    states['state'+i]=kind===0?{clip:pick()}
      :kind===1?{blend:{parameter:x,samples:increasing(whole(2,5),-3,3).map(at=>({at,clip:pick(sync)})),...more}}
      :kind===2?{space:{parameters:[x,y],samples:Array.from({length:whole(3,9)},()=>({at:chance(.3)?[whole(-3,3),whole(-3,3)]:[between(-3,3),between(-3,3)],clip:pick(sync)})),...more}}
      :(()=>{const xs=increasing(whole(2,4),-3,3), ys=increasing(whole(2,3),-3,3);return {grid:{parameters:[x,y],xs,ys,clips:ys.map(()=>xs.map(()=>pick(sync))),...more}};})();
  }
  const all=Object.keys(states), transitions=[];
  for(let i=0;i<whole(1,9);i++){
    const from=chance(.25)?'*':one(all), to=one(all), when=[];
    for(let k=0;k<whole(0,2);k++)when.push(chance(.4)&&events.length?{event:one(events)}:{parameter:one(names),[one(['above','below'])]:between(-2.5,2.5)});
    const ends=from!=='*'&&states[from].clip!==undefined&&!clips[states[from].clip].loop&&chance(.5), restart=from===to||(from==='*'&&chance(.5)), fade=chance(.15)?0:whole(1,40);
    transitions.push({from,to,ticks:fade,...(chance(.5)&&{ease:one(['linear','smooth'])}),...(when.length&&{when}),...((!when.length&&!ends||chance(.2))&&{afterTicks:whole(1,30)}),...(ends&&{atEnd:true}),...(restart&&{restart:true}),...(fade&&chance(.2)&&{freeze:true})});
  }
  const document={format:'this.pose-graph/1',rig,clips,parameters,...(events.length&&{events}),states,initial:one(all),transitions};
  let given={};
  const script=Array.from({length:ticks},()=>{
    if(chance(.1))given=Object.fromEntries(names.filter(()=>chance(.7)).map(name=>[name,between(-4,4)]));
    return {...(Object.keys(given).length&&{parameters:given}),...(events.length&&chance(.08)&&{events:[one(events)]})};
  });
  return {kind:'graph',document,script,stop:whole(1,ticks-1),previous:chance(.5)};
}

const cases=[];
while(cases.filter(each=>each.kind==='graph').length<400){
  const each=graphCase();
  // Points on one line are refused; such cases are kept too, but few.
  try{admitPoseGraph(each.document);cases.push(each);}catch(error){if(!(error instanceof RangeError))throw error;if(chance(.2))cases.push(each);}
}
for(let i=0;i<150;i++){
  const {rig,pose}=figure();
  cases.push({kind:'clip',rig,clip:clipOf(pose,chance(.5)),elapsed:whole(0,200)},{kind:'resolve',rig,pose:pose()});
  const base=pose(), some=()=>Object.fromEntries(Object.entries(pose()).filter(()=>chance(.7))), reference=some();
  cases.push({kind:'blend',base,layers:[{pose:some(),weight:random()},{pose:some(),...(chance(.7)&&{weight:random()}),mask:Object.fromEntries(Object.keys(base).filter(()=>chance(.6)).map(name=>[name,random()]))},
    {pose:Object.fromEntries(Object.entries(pose()).filter(([name])=>name in reference)),reference,weight:random()}],...(chance(.5)&&{previous:pose()})});
  cases.push({kind:'space',samples:increasing(whole(1,5),-3,3).map(at=>({at,pose:pose()})),value:between(-4,4)});
  const near=rotation();cases.push({kind:'slerp',from:near,to:chance(.3)?near.map(v=>-v):chance(.3)?(q=>{const n=Math.hypot(...q);return q.map(v=>v/n);})(near.map(v=>v+between(-1e-8,1e-8))):rotation(),weight:one([0,1,random()])});
  const ticks=[0,...increasing(whole(1,4),1,50).map(Math.round)].filter((tick,k,all)=>!k||tick>all[k-1]), from=whole(0,90);
  cases.push({kind:'root',track:{keys:ticks.map(tick=>({tick,position:vector(2)})),...(chance(.5)&&{loop:true})},from,to:from+whole(0,90),pose:{hips:{position:vector(1)},leg:{rotation:rotation()}}});
}
// Refusals: one fault at a time in a document, a state and a pose that hold together otherwise.
const plain={bones:[{name:'hips'},{name:'leg',parent:'hips',rest:{position:[0,-1,0]}}]}, still=(length,loop,turn=0)=>({length,loop,keys:[{tick:0,pose:{leg:{rotation:[0,0,Math.sin(turn),Math.cos(turn)]}},morphs:{smile:0}},{tick:length,pose:{leg:{rotation:[0,0,Math.sin(turn+.3),Math.cos(turn+.3)]}},morphs:{smile:1}}]});
const sound={format:'this.pose-graph/1',rig:plain,clips:{idle:still(20,true),walk:still(30,true,.5),hit:still(12,false,1)},parameters:{speed:{default:0,min:0,max:4,smooth:6},side:{default:0,min:-1,max:1}},events:['hit'],
  states:{stand:{clip:'idle'},move:{blend:{parameter:'speed',samples:[{at:0,clip:'idle'},{at:2,clip:'walk'}],sync:true}},strike:{clip:'hit'},steer:{space:{parameters:['speed','side'],samples:[{at:[0,0],clip:'idle'},{at:[2,0],clip:'walk'},{at:[1,1],clip:'walk'}]}},
    turn:{grid:{parameters:['speed','side'],xs:[0,2],ys:[-1,1],clips:[['idle','walk'],['walk','idle']]}}},
  initial:'stand',transitions:[{from:'stand',to:'move',ticks:10,when:[{parameter:'speed',above:.5}]},{from:'*',to:'strike',ticks:5,when:[{event:'hit'}],restart:true},{from:'strike',to:'stand',ticks:8,atEnd:true}]};
const faults=[d=>{d.format='this.pose-graph/2';},d=>{d.name='x';},d=>{delete d.rig;},d=>{d.rig=[];},d=>{d.rig.bones=[];},d=>{d.rig.bones[1].name='hips';},d=>{d.rig.bones[0].parent='leg';},d=>{d.rig.bones[1].parent=null;},d=>{d.rig.bones[1].rest={turn:1};},
  d=>{d.rig.bones[1].rest.rotation=[0,0,0,2];},d=>{d.rig.bones[1].rest.position=[0,1];},d=>{d.rig.bones[1].rest.scale=[1,0,1];},d=>{d.rig.bones[1].rest.scale=null;},d=>{d.rig.bones=Array.from({length:257},(_,i)=>({name:'b'+i}));},
  d=>{d.clips={};},d=>{d.clips=null;},d=>{d.clips['']=d.clips.idle;},d=>{d.clips.idle.speed=1;},d=>{d.clips.idle.length=0;},d=>{d.clips.idle.length=1.5;},d=>{d.clips.idle.loop=1;},d=>{d.clips.idle.keys=[];},d=>{d.clips.idle.keys[0].tick=1;},d=>{d.clips.idle.keys[1].tick=21;},d=>{d.clips.idle.keys[1].tick=0;},
  d=>{d.clips.idle.keys[1].pose.tail={position:[0,0,0]};},d=>{d.clips.idle.keys[1].pose.leg={};},d=>{d.clips.idle.keys[1].pose.leg.rotation=[1,1,1,1];},d=>{d.clips.idle.keys[1].pose.leg.position=[0,0,2e6];},d=>{d.clips.idle.keys[1].pose.leg.position=[0,0,0];},d=>{d.clips.idle.keys[1].pose.leg.shear=1;},d=>{delete d.clips.idle.keys[1].pose;},
  d=>{d.clips.idle.keys[1].morphs.smile=2;},d=>{d.clips.idle.keys[1].morphs={};},d=>{d.clips.idle.keys[0].name='a';},d=>{d.parameters.speed.min=2;},d=>{d.parameters.speed.max=null;},d=>{d.parameters.speed.smooth=1;},d=>{d.parameters.speed.unit='m';},d=>{d.parameters=[];},d=>{d.events=['hit','hit'];},d=>{d.events=[''];},d=>{d.events='hit';},
  d=>{d.states={};},d=>{d.states['*']=d.states.stand;},d=>{d.states.stand={};},d=>{d.states.stand={clip:'idle',blend:{}};},d=>{d.states.stand.clip='jump';},d=>{d.states.stand={blend:null};},d=>{d.states.stand={space:null};},d=>{d.states.move.blend.samples='x';},d=>{d.states.move.blend.samples.pop();},d=>{d.states.move.blend.samples[1].at=0;},
  d=>{d.states.move.blend.samples[1].clip='jump';},d=>{d.states.move.blend.parameter='pace';},d=>{d.states.move.blend.sync=1;},d=>{d.states.move.blend.samples[1].clip='hit';},d=>{d.states.steer.space.parameters=['speed','speed'];},d=>{d.states.steer.space.parameters=['speed','pace'];},d=>{d.states.steer.space.samples.pop();},
  d=>{d.states.steer.space.samples[2].at=[1,0];},d=>{d.states.steer.space.samples[2].at=[1];},d=>{d.states.steer.space.samples[2].clip=3;},d=>{d.states.turn.grid.clips.pop();},d=>{d.states.turn.grid.xs=[2,0];},d=>{d.states.turn.grid.ys=[0];},d=>{d.states.turn.grid.clips[1][0]='jump';},d=>{d.states.turn.grid.sync=true;d.states.turn.grid.clips[0][0]='hit';},
  d=>{d.initial='jump';},d=>{delete d.initial;},d=>{d.clips.hit.keys.forEach(key=>{key.pose.hips={position:[0,0,0]};});},d=>{d.transitions={};},d=>{d.transitions[0].speed=1;},d=>{d.transitions[0].from='jump';},d=>{d.transitions[0].to='*';},d=>{d.transitions[0].to='stand';},d=>{d.transitions[0].restart=true;},d=>{d.transitions[0].ticks=-1;},d=>{d.transitions[0].ticks=3601;},
  d=>{d.transitions[0].ease='bounce';},d=>{d.transitions[0].ease=null;},d=>{d.transitions[0].freeze=false;},d=>{d.transitions[0].ticks=0;d.transitions[0].freeze=true;},d=>{d.transitions[0].when=null;},d=>{d.transitions[0].when=[];},d=>{d.transitions[0].when[0].below=1;},d=>{d.transitions[0].when[0].above='1';},d=>{d.transitions[0].when[0].parameter='pace';},
  d=>{d.transitions[1].when[0].event='jump';},d=>{d.transitions[1].when[0].parameter='speed';},d=>{d.transitions[0].when=Array(9).fill({parameter:'speed',above:1});},d=>{d.transitions[0].afterTicks=-1;},d=>{d.transitions[0].atEnd=true;},d=>{d.transitions[1].atEnd=true;},d=>{d.transitions[2].atEnd=false;}];
for(const fault of [()=>{},...faults]){const document=structuredClone(sound);fault(document);cases.push({kind:'graph',document,script:[{parameters:{speed:3}},{events:['hit']},{},{parameters:{side:1}}]});}
cases.push(...[{parameters:{pace:1}},{events:['jump']}].map(step=>({kind:'graph',document:sound,script:[{},step]})));
{
  const graph=admitPoseGraph(sound);
  let state=initialGraphState(graph);
  for(let tick=1;tick<=12;tick++)state=advanceGraph(graph,state,{speed:3},tick===12?['hit']:[]);
  const text=encodeGraphState(graph,state);
  const keep=(value,document=sound)=>cases.push({kind:'decode',document,text:typeof value==='string'?value:JSON.stringify(value)});
  const change=(...edits)=>edits.forEach(edit=>{const copy=JSON.parse(text);edit(copy);keep(copy);});
  keep(text);keep('{');keep('[]');keep('null');
  change(s=>{s.graph='0';},s=>{s.tick=-1;},s=>{s.tick=2.5;},s=>{delete s.tick;},s=>{s.state='jump';},s=>{s.since=13;},s=>{s.age=1;},s=>{s.phase=0;},s=>{s.fade.from.phase=1;},s=>{delete s.fade.from.phase;},s=>{s.fade.from.state='jump';},s=>{s.fade.from.since=13;},s=>{s.fade.from.smoothed={speed:1};},s=>{s.smoothed.speed=5;},
    s=>{s.smoothed={};},s=>{delete s.smoothed;},s=>{s.smoothed.side=1;},s=>{s.fade.ticks=0;},s=>{s.fade.ease='x';},s=>{s.tick=40;},s=>{s.fade=null;},s=>{delete s.fade;},s=>{s.fade=3;},s=>{s.fade.frozen=null;},s=>{delete s.fade.from;},s=>{for(let k=0,at=s;k<5;k++){at.fade={ticks:3600,ease:'linear',from:{state:'stand',since:0,fade:null}};at=at.fade.from;}});
  const held={...sound,transitions:[{...sound.transitions[0],freeze:true}]}, holding=admitPoseGraph(held);
  let later=initialGraphState(holding);while(!later.fade)later=advanceGraph(holding,later,{speed:4});
  const cold=JSON.parse(encodeGraphState(holding,later)), thaw=(...edits)=>edits.forEach(edit=>{const copy=structuredClone(cold);edit(copy.fade.frozen);keep(copy,held);});
  thaw(()=>{},f=>{f.pose.hips={position:[0,0,0]};},f=>{f.pose.leg.rotation=[0,0,0,2];},f=>{f.pose={};},f=>{delete f.morphs;},f=>{f.morphs.frown=0;},f=>{f.morphs.smile=2;},f=>{f.tick=1;});
}
for(const [layers,base={leg:{rotation:[0,0,0,1]}}] of [[[{pose:{arm:{rotation:[0,0,0,1]}}}]],[[{pose:{leg:{rotation:[0,0,0,1]}},weight:2}]],[[{pose:{leg:{rotation:[0,0,1,1]}}}]],[[{pose:{leg:{position:[0,0,2e6]}}}]],[[{pose:{leg:{rotation:[0,0,0,1]}},mask:{leg:3}}]],
  [[{pose:{leg:{rotation:[0,0,0,1]}},reference:{leg:{position:[0,0,0]}}}]],[[{pose:{leg:{position:[0,0,0]}},reference:{leg:{position:[0,0,0]}}}]],[[{pose:{leg:{scale:[1,1,1]}},reference:{leg:{scale:[1,0,1]}}}],{leg:{scale:[1,1,1]}}],[Array(17).fill({pose:{}})],[[],{leg:{rotation:[0,0,0,3]}}]])cases.push({kind:'blend',base,layers});
cases.push({kind:'slerp',from:[0,0,0,2],to:[0,0,0,1],weight:.5},{kind:'slerp',from:[0,0,0,1],to:[0,0,0,1],weight:1.5},{kind:'space',samples:[],value:0},{kind:'space',samples:[{at:1,pose:{}},{at:0,pose:{}}],value:0},{kind:'space',samples:[{at:0,pose:{leg:{rotation:[0,0,0,1]}}},{at:1,pose:{}}],value:.5},
  {kind:'root',track:{keys:[{tick:0,position:[0,0,0]}]},from:0,to:1,pose:{hips:{position:[0,0,0]}}},{kind:'root',track:{keys:[{tick:1,position:[0,0,0]},{tick:2,position:[0,0,0]}]},from:0,to:1,pose:{hips:{position:[0,0,0]}}},{kind:'root',track:{keys:[{tick:0,position:[0,0,0]},{tick:2,position:[0,0,0]}]},from:3,to:1,pose:{hips:{position:[0,0,0]}}},
  {kind:'root',track:{keys:[{tick:0,position:[0,0,0]},{tick:2,position:[0,0,0]}]},from:0,to:1,pose:{leg:{position:[0,0,0]}}},{kind:'resolve',rig:plain,pose:{tail:{position:[0,0,0]}}},{kind:'resolve',rig:plain,pose:{leg:{}}},{kind:'resolve',rig:plain,pose:{leg:{rotation:[0,0,0,2]}}});

function twin({kind,...input}){
  try{
    if(kind==='slerp')return slerpRotation(input.from,input.to,input.weight);
    if(kind==='space')return blendSpace1D(input.samples,input.value);
    if(kind==='blend')return blendPoses(input.base,input.layers,input.previous?{previous:input.previous}:{});
    if(kind==='resolve')return resolveRigPose(input.rig,input.pose);
    if(kind==='clip')return samplePoseClip(input.rig,input.clip,input.elapsed);
    if(kind==='root'){const delta=rootMotionDelta(input.track,input.from,input.to), at=sampleRootTrack(input.track,input.to);return {delta,...at,still:withoutRootMotion(input.pose,'hips',input.track)};}
    const graph=admitPoseGraph(input.document);
    if(kind==='decode')return encodeGraphState(graph,decodeGraphState(graph,input.text));
    let state=initialGraphState(graph), previous;
    const ticks=[], journal=[];
    for(const step of [undefined,...input.script]){
      const parameters=step?.parameters??{};
      if(step){state=advanceGraph(graph,state,parameters,step.events??[]);journal.push({tick:state.tick,parameters,events:step.events??[]});}
      if(ticks.length===input.stop)state=decodeGraphState(graph,encodeGraphState(graph,state));
      const {transition=null,...posed}=poseOf(graph,state,parameters,previous?{previous}:{});
      ticks.push({kept:encodeGraphState(graph,state),...posed,transition});
      if(input.previous)previous=posed.pose;
    }
    return {signature:graph.signature,document:JSON.stringify(graph.document),ticks,replayed:encodeGraphState(graph,replayGraph(graph,journal,state.tick))===encodeGraphState(graph,state)};
  }catch(error){
    if(!(error instanceof RangeError))throw error;
    return {error:error.message};
  }
}
const run=spawnSync('cargo',['run','--quiet','--locked','--release','-p','this-3d-pose','--example','pose_cases'],{cwd:fileURLToPath(new URL('../',import.meta.url)),input:JSON.stringify(cases),encoding:'utf8',timeout:400_000,maxBuffer:1<<30});
if(run.error||run.status!==0)throw new Error(run.stderr,{cause:run.error});
const native=JSON.parse(run.stdout);
equal(native.length,cases.length);

let numbers=0, worst=0, identical=0, refused=0, states=0, alike=0, held=0;
function compare(a,b,path){
  if(typeof b==='number'){
    equal(typeof a,'number',path);
    const off=Math.abs(a-b);worst=Math.max(worst,off);numbers++;if(a===b)identical++;
    ok(off<=TOLERANCE,`${path}: ${a} in JavaScript, ${b} in Rust`);return;
  }
  if(b===null||typeof b!=='object'){equal(a,b,path);return;}
  equal(Array.isArray(a),Array.isArray(b),path);
  deepEqual(Object.keys(a).sort(),Object.keys(b).sort(),path);
  for(const key of Object.keys(b)){
    if(key!=='kept'){compare(a[key],b[key],path+'.'+key);continue;}
    // A state is the same text on both sides, but for a pose held still, which went through a sine.
    states++;
    if(a.kept===b.kept){alike++;continue;}
    ok(a.kept.includes('"frozen"'),`${path}: the state is ${a.kept} in JavaScript, ${b.kept} in Rust`);
    held++;compare(JSON.parse(a.kept),JSON.parse(b.kept),path+'.kept');
  }
}
const kinds={}, reached=new Set();
cases.forEach((input,i)=>{
  const web=twin(input);
  if(native[i].error||web.error){refused++;equal(native[i].error,web.error,`${input.kind}#${i}: refused for the same reason`);return;}
  kinds[input.kind]=(kinds[input.kind]??0)+1;
  if(input.kind==='graph'){ok(web.replayed&&native[i].replayed,'a cold replay is the state');for(const {kept} of web.ticks)for(const word of ['"from"','"frozen"','"phase"','"smoothed"'])if(kept.includes(word))reached.add(word);}
  compare(web,native[i],input.kind+'#'+i);
});
ok(refused>=130,'the corpus must keep its refused inputs: '+refused);
equal(reached.size,4,'the corpus reaches fades, held poses, phases and smoothed parameters');
console.log(`Poses and graphs: ${cases.length} cases (${JSON.stringify(kinds)}, ${refused} refused for the same reason); ${states} graph states, ${alike} the same text, ${held} with a held pose that differs in its last digits; `
  +`${numbers} numbers, ${identical} bit-identical, largest difference ${worst.toExponential(1)} (tolerance ${TOLERANCE}).`);
