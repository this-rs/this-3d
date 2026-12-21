// An animation graph on an explicit integer tick clock, without a renderer:
// clips keyed by ticks, states, conditioned transitions, one- and two-axis
// blends, and retargeting between compatible rigs. The graph keeps nothing:
// its whole memory is one small JSON value that the host owns.
import {blendPoses, MAX_BONES, COORDINATE_LIMIT} from './pose-blend.js';

export const GRAPH_FORMAT='this.pose-graph/1';
export const MAX_CLIPS=64, MAX_CLIP_KEYS=4096, MAX_CLIP_TICKS=216000, MAX_MORPHS=64, MAX_PARAMETERS=32, MAX_STATES=64,
  MAX_TRANSITIONS=256, MAX_CONDITIONS=8, MAX_BLEND_SAMPLES=32, MAX_GRID=8, MAX_FADE_TICKS=3600, MAX_FADE_DEPTH=4,
  MAX_JOURNAL=65536, MAX_TICK=0x7fffffff;

const fail=(path,message)=>{throw new RangeError('pose-graph: '+path+': '+message);};
const plain=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const finite=(v,min,max)=>typeof v==='number'&&Number.isFinite(v)&&v>=min&&v<=max;
const int=(v,min,max)=>Number.isInteger(v)&&v>=min&&v<=max;
const named=value=>typeof value==='string'&&value.length>0&&value.length<=120;
const only=(value,allowed,path)=>{
  if(!plain(value))fail(path,'expected an object');
  for(const key of Object.keys(value))if(!allowed.includes(key))fail(path+'.'+key,'unknown field');
};
const entries=(value,max,path)=>{
  if(!plain(value))fail(path,'expected an object');
  const list=Object.entries(value);
  if(list.length>max)fail(path,'at most '+max+' entries');
  for(const [key] of list)if(!named(key))fail(path+'.'+key,'expected a name of 1 to 120 characters');
  return list;
};
const freeze=value=>{
  if(value!==null&&typeof value==='object'&&!Object.isFrozen(value)){Object.freeze(value);Object.values(value).forEach(freeze);}
  return value;
};
const quat=q=>Array.isArray(q)&&q.length===4&&q.every(v=>finite(v,-1.000001,1.000001))&&Math.abs(Math.hypot(...q)-1)<=1e-6;
const vec3=v=>Array.isArray(v)&&v.length===3&&v.every(x=>finite(x,-COORDINATE_LIMIT,COORDINATE_LIMIT));
const dot4=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2]+a[3]*b[3];
const multiply=(a,b)=>[a[3]*b[0]+a[0]*b[3]+a[1]*b[2]-a[2]*b[1],a[3]*b[1]-a[0]*b[2]+a[1]*b[3]+a[2]*b[0],
  a[3]*b[2]+a[0]*b[1]-a[1]*b[0]+a[2]*b[3],a[3]*b[3]-a[0]*b[0]-a[1]*b[1]-a[2]*b[2]];
const turn=(q,v)=>{
  const [x,y,z,w]=q, tx=2*(y*v[2]-z*v[1]), ty=2*(z*v[0]-x*v[2]), tz=2*(x*v[1]-y*v[0]);
  return [v[0]+w*tx+y*tz-z*ty,v[1]+w*ty+z*tx-x*tz,v[2]+w*tz+x*ty-y*tx];
};
// An identity against mix-ups (a state handed to another graph), not a security digest.
const digest=text=>{
  let a=0x811c9dc5, b=0x9747b28c;
  for(let i=0;i<text.length;i++){const c=text.charCodeAt(i);a=Math.imul(a^c,0x01000193);b=Math.imul(b^c,0x5bd1e995);b^=b>>>13;}
  return (a>>>0).toString(16).padStart(8,'0')+(b>>>0).toString(16).padStart(8,'0');
};

function readRig(rig,path){
  only(rig,['bones'],path);
  if(!Array.isArray(rig.bones)||rig.bones.length<1||rig.bones.length>MAX_BONES)fail(path+'.bones','expected 1 to '+MAX_BONES+' bones');
  const bones=new Map();
  rig.bones.forEach((bone,i)=>{
    const at=path+'.bones['+i+']';
    only(bone,['name','parent','rest'],at);
    if(!named(bone.name)||bones.has(bone.name))fail(at+'.name','expected a unique bone name');
    if(bone.parent!==undefined&&!bones.has(bone.parent))fail(at+'.parent','a parent is listed before its children');
    const rest=bone.rest??{};
    only(rest,['rotation','position'],at+'.rest');
    const rotation=rest.rotation??[0,0,0,1], position=rest.position??[0,0,0];
    if(!quat(rotation))fail(at+'.rest.rotation','expected a unit quaternion');
    if(!vec3(position))fail(at+'.rest.position','expected a bounded vector');
    bones.set(bone.name,{name:bone.name,parent:bone.parent??null,rest:{rotation:[...rotation],position:[...position]}});
  });
  return bones;
}
const writeRig=bones=>({bones:[...bones.values()].map(({name,parent,rest})=>({name,...(parent!==null&&{parent}),rest}))});

function readPose(pose,path,bones){
  const out={};
  for(const [bone,value] of entries(pose,MAX_BONES,path)){
    const at=path+'.'+bone;
    if(!bones.has(bone))fail(at,'not a bone of this rig');
    only(value,['rotation','position'],at);
    if(value.rotation===undefined&&value.position===undefined)fail(at,'poses nothing');
    if(value.rotation!==undefined&&!quat(value.rotation))fail(at+'.rotation','expected a unit quaternion');
    if(value.position!==undefined&&!vec3(value.position))fail(at+'.position','expected a bounded vector');
    out[bone]={...(value.rotation&&{rotation:[...value.rotation]}),...(value.position&&{position:[...value.position]})};
  }
  return out;
}
const shapeOf=pose=>JSON.stringify(Object.keys(pose).sort().map(bone=>[bone,!!pose[bone].rotation,!!pose[bone].position]));

function readMorphs(morphs,path){
  const out={};
  for(const [key,value] of entries(morphs,MAX_MORPHS,path)){
    if(!finite(value,0,1))fail(path+'.'+key,'expected a weight within 0..1');
    out[key]=value;
  }
  return out;
}

function readClip(clip,path,bones){
  only(clip,['length','loop','keys'],path);
  const {length,loop=false,keys}=clip;
  if(!int(length,1,MAX_CLIP_TICKS))fail(path+'.length','expected 1 to '+MAX_CLIP_TICKS+' ticks');
  if(typeof loop!=='boolean')fail(path+'.loop','expected a boolean');
  if(!Array.isArray(keys)||keys.length<1||keys.length>MAX_CLIP_KEYS)fail(path+'.keys','expected 1 to '+MAX_CLIP_KEYS+' keys');
  let shape, morphShape;
  const out=keys.map((key,i)=>{
    const at=path+'.keys['+i+']';
    only(key,['tick','pose','morphs'],at);
    if(!int(key.tick,0,length)||(i===0?key.tick!==0:key.tick<=keys[i-1].tick))
      fail(at+'.tick','keys start at tick 0 and increase strictly within the clip');
    const pose=readPose(key.pose,at+'.pose',bones), morphs=readMorphs(key.morphs??{},at+'.morphs');
    const own=shapeOf(pose), ownMorphs=JSON.stringify(Object.keys(morphs).sort());
    if(i===0){shape=own;morphShape=ownMorphs;}
    else if(own!==shape)fail(at+'.pose','every key of a clip poses the same bones and channels');
    else if(ownMorphs!==morphShape)fail(at+'.morphs','every key of a clip weighs the same morphs');
    return {tick:key.tick,pose,morphs};
  });
  return {length,loop,keys:out,shape};
}
const writeClip=({length,loop,keys})=>({length,loop,keys:keys.map(({tick,pose,morphs})=>({tick,pose,morphs}))});

// Poses that reach this point were admitted bone by bone and pose the same channels, so they are
// blended without a second check: the arithmetic of `blendPoses`, shortest arc included.
function mixPose(a,b,weight){
  const out={};
  for(const bone in a){
    const from=a[bone], to=b[bone], mixed=out[bone]={};
    if(from.rotation){
      const p=from.rotation, q=to.rotation;
      let cosine=dot4(p,q);
      const sign=cosine<0?-1:1;
      cosine*=sign;
      let x, y, z, w;
      if(cosine>1-1e-12){
        x=p[0]+(sign*q[0]-p[0])*weight;y=p[1]+(sign*q[1]-p[1])*weight;z=p[2]+(sign*q[2]-p[2])*weight;w=p[3]+(sign*q[3]-p[3])*weight;
      }else{
        const angle=Math.acos(Math.min(1,cosine)), scale=1/Math.sin(angle);
        const k=Math.sin((1-weight)*angle)*scale, l=Math.sin(weight*angle)*scale*sign;
        x=k*p[0]+l*q[0];y=k*p[1]+l*q[1];z=k*p[2]+l*q[2];w=k*p[3]+l*q[3];
      }
      const n=Math.hypot(x,y,z,w);
      mixed.rotation=[x/n,y/n,z/n,w/n];
    }
    if(from.position){
      const p=from.position, q=to.position;
      mixed.position=[p[0]+(q[0]-p[0])*weight,p[1]+(q[1]-p[1])*weight,p[2]+(q[2]-p[2])*weight];
    }
  }
  return out;
}

function mix(a,b,weight){
  // Exact at both ends: a key, a finished fade and a blend on a sample are returned untouched.
  if(weight<=0)return a;
  if(weight>=1)return b;
  const morphs={};
  for(const key of new Set([...Object.keys(a.morphs),...Object.keys(b.morphs)])){
    const from=a.morphs[key]??0;
    morphs[key]=from+((b.morphs[key]??0)-from)*weight;
  }
  return {pose:mixPose(a.pose,b.pose,weight),morphs};
}

function sampleClip(clip,elapsed){
  // The pose is held after the last key; a looping clip starts again every `length` ticks.
  const local=clip.loop?elapsed%clip.length:Math.min(elapsed,clip.length), keys=clip.keys;
  let low=0, high=keys.length-1;
  while(low<high){
    const middle=(low+high+1)>>1;
    if(keys[middle].tick<=local)low=middle;else high=middle-1;
  }
  const a=keys[low], b=keys[low+1];
  return a.tick===local||!b?a:mix(a,b,(local-a.tick)/(b.tick-a.tick));
}

// Index of the lower neighbour and the weight of the upper one, clamped to the axis.
function along(axis,value){
  let upper=axis.findIndex(at=>at>=value);
  if(upper===-1)upper=axis.length-1;
  if(upper===0)return [0,0];
  return [upper-1,Math.max(0,Math.min(1,(value-axis[upper-1])/(axis[upper]-axis[upper-1])))];
}

function sampleState(compiled,state,elapsed,parameters){
  const clip=id=>sampleClip(compiled.clips.get(id),elapsed);
  if(state.kind==='clip')return clip(state.clip);
  if(state.kind==='blend'){
    const [i,w]=along(state.at,parameters[state.parameter]);
    return w===0?clip(state.clips[i]):mix(clip(state.clips[i]),clip(state.clips[i+1]),w);
  }
  // Two axes on a grid: along x in the two neighbouring rows, then along y between them.
  const [i,wx]=along(state.xs,parameters[state.parameters[0]]), [j,wy]=along(state.ys,parameters[state.parameters[1]]);
  const row=r=>wx===0?clip(state.rows[r][i]):mix(clip(state.rows[r][i]),clip(state.rows[r][i+1]),wx);
  return wy===0?row(j):mix(row(j),row(j+1),wy);
}

const ease=(kind,t)=>kind==='smooth'?t*t*(3-2*t):t;
function sampleLevel(compiled,level,tick,parameters){
  const own=sampleState(compiled,compiled.states.get(level.state),tick-level.since,parameters);
  if(!level.fade||tick>=level.since+level.fade.ticks)return own;
  return mix(sampleLevel(compiled,level.fade.from,tick,parameters),own,ease(level.fade.ease,(tick-level.since)/level.fade.ticks));
}

function readState(state,path,graph){
  only(state,['clip','blend','grid'],path);
  const kinds=['clip','blend','grid'].filter(kind=>state[kind]!==undefined);
  if(kinds.length!==1)fail(path,'expected exactly one of clip, blend or grid');
  const clip=(value,at)=>{if(!named(value)||!graph.clips.has(value))fail(at,'unknown clip');return value;};
  const parameter=(value,at)=>{if(!named(value)||!graph.parameters.has(value))fail(at,'unknown parameter');return value;};
  const axis=(values,at,max)=>{
    if(!Array.isArray(values)||values.length<2||values.length>max||
      values.some((v,i)=>!finite(v,-COORDINATE_LIMIT,COORDINATE_LIMIT)||(i>0&&!(v>values[i-1]))))fail(at,'expected 2 to '+max+' strictly increasing values');
    return [...values];
  };
  if(state.clip!==undefined)return {kind:'clip',clip:clip(state.clip,path+'.clip'),clips:[state.clip]};
  if(state.blend!==undefined){
    const at=path+'.blend';
    only(state.blend,['parameter','samples'],at);
    const samples=state.blend.samples;
    if(!Array.isArray(samples))fail(at+'.samples','expected a list of samples');
    samples.forEach((sample,i)=>only(sample,['at','clip'],at+'.samples['+i+']'));
    const positions=axis(samples.map(sample=>sample.at),at+'.samples',MAX_BLEND_SAMPLES);
    return {kind:'blend',parameter:parameter(state.blend.parameter,at+'.parameter'),at:positions,
      clips:samples.map((sample,i)=>clip(sample.clip,at+'.samples['+i+'].clip'))};
  }
  const at=path+'.grid', grid=state.grid;
  only(grid,['parameters','xs','ys','clips'],at);
  if(!Array.isArray(grid.parameters)||grid.parameters.length!==2||grid.parameters[0]===grid.parameters[1])fail(at+'.parameters','expected two distinct parameters');
  const parameters=grid.parameters.map((value,i)=>parameter(value,at+'.parameters['+i+']'));
  const xs=axis(grid.xs,at+'.xs',MAX_GRID), ys=axis(grid.ys,at+'.ys',MAX_GRID);
  if(!Array.isArray(grid.clips)||grid.clips.length!==ys.length||grid.clips.some(row=>!Array.isArray(row)||row.length!==xs.length))
    fail(at+'.clips','expected one row per y value, each with one clip per x value');
  const rows=grid.clips.map((row,j)=>row.map((value,i)=>clip(value,at+'.clips['+j+']['+i+']')));
  return {kind:'grid',parameters,xs,ys,rows,clips:rows.flat()};
}
const writeState=state=>state.kind==='clip'?{clip:state.clip}
  :state.kind==='blend'?{blend:{parameter:state.parameter,samples:state.at.map((at,i)=>({at,clip:state.clips[i]}))}}
  :{grid:{parameters:state.parameters,xs:state.xs,ys:state.ys,clips:state.rows}};

function readTransition(transition,path,graph){
  only(transition,['from','to','ticks','ease','when','afterTicks','atEnd'],path);
  const {from,to,ticks,ease:curve='linear',when=[],afterTicks,atEnd}=transition;
  if(!graph.states.has(from))fail(path+'.from','unknown state');
  if(!graph.states.has(to))fail(path+'.to','unknown state');
  if(from===to)fail(path+'.to','a transition leaves its state');
  if(!int(ticks,0,MAX_FADE_TICKS))fail(path+'.ticks','expected 0 to '+MAX_FADE_TICKS+' ticks');
  if(curve!=='linear'&&curve!=='smooth')fail(path+'.ease','expected linear or smooth');
  if(!Array.isArray(when)||when.length>MAX_CONDITIONS)fail(path+'.when','expected at most '+MAX_CONDITIONS+' conditions');
  const conditions=when.map((condition,i)=>{
    const at=path+'.when['+i+']';
    only(condition,['parameter','above','below'],at);
    if(!graph.parameters.has(condition.parameter))fail(at+'.parameter','unknown parameter');
    const sides=['above','below'].filter(side=>condition[side]!==undefined);
    if(sides.length!==1||!finite(condition[sides[0]],-COORDINATE_LIMIT,COORDINATE_LIMIT))fail(at,'expected exactly one finite bound, above or below');
    return {parameter:condition.parameter,[sides[0]]:condition[sides[0]]};
  });
  if(afterTicks!==undefined&&!int(afterTicks,0,MAX_TICK))fail(path+'.afterTicks','expected a number of ticks');
  if(atEnd!==undefined){
    const source=graph.states.get(from);
    if(atEnd!==true||source.kind!=='clip'||graph.clips.get(source.clip).loop)fail(path+'.atEnd','only a state playing one clip that does not loop has an end');
  }
  // Without a condition a transition would fire on the tick after its state began.
  if(conditions.length===0&&afterTicks===undefined&&atEnd===undefined)fail(path,'a transition needs a condition');
  return {from,to,ticks,ease:curve,when:conditions,...(afterTicks!==undefined&&{afterTicks}),...(atEnd&&{atEnd:true})};
}

const compiledGraphs=new WeakMap();
const compiledOf=graph=>compiledGraphs.get(graph)??fail('graph','not a graph returned by admitPoseGraph');

/**
 * Check a graph document once and return a frozen handle. Every refusal is a
 * RangeError that names the offending path.
 */
export function admitPoseGraph(document){
  only(document,['format','rig','clips','parameters','states','initial','transitions'],'graph');
  if(document.format!==GRAPH_FORMAT)fail('graph.format','expected '+GRAPH_FORMAT);
  const bones=readRig(document.rig,'graph.rig'), graph={bones,clips:new Map(),parameters:new Map(),states:new Map(),outgoing:new Map()};
  const clips=entries(document.clips,MAX_CLIPS,'graph.clips');
  if(clips.length<1)fail('graph.clips','expected at least one clip');
  for(const [id,clip] of clips)graph.clips.set(id,readClip(clip,'graph.clips.'+id,bones));
  for(const [id,parameter] of entries(document.parameters??{},MAX_PARAMETERS,'graph.parameters')){
    const at='graph.parameters.'+id;
    only(parameter,['default','min','max'],at);
    const {min,max}=parameter, initial=parameter.default;
    if(!finite(min,-COORDINATE_LIMIT,COORDINATE_LIMIT)||!finite(max,min,COORDINATE_LIMIT)||!finite(initial,min,max))
      fail(at,'expected finite min <= default <= max');
    graph.parameters.set(id,{default:initial,min,max});
  }
  const states=entries(document.states,MAX_STATES,'graph.states');
  if(states.length<1)fail('graph.states','expected at least one state');
  let shape;
  for(const [id,state] of states){
    const read=readState(state,'graph.states.'+id,graph);
    // One graph poses one set of bones: a fade between two states is then defined everywhere.
    for(const clip of read.clips){
      shape??=graph.clips.get(clip).shape;
      if(graph.clips.get(clip).shape!==shape)fail('graph.states.'+id,'clip '+clip+' does not pose the same bones and channels as the rest of the graph');
    }
    graph.states.set(id,read);
  }
  if(!graph.states.has(document.initial))fail('graph.initial','unknown state');
  const transitions=document.transitions??[];
  if(!Array.isArray(transitions)||transitions.length>MAX_TRANSITIONS)fail('graph.transitions','expected at most '+MAX_TRANSITIONS+' transitions');
  const listed=transitions.map((transition,i)=>readTransition(transition,'graph.transitions['+i+']',graph));
  for(const transition of listed)graph.outgoing.set(transition.from,[...graph.outgoing.get(transition.from)??[],transition]);
  const normalized={format:GRAPH_FORMAT,rig:writeRig(bones),
    clips:Object.fromEntries([...graph.clips].map(([id,clip])=>[id,writeClip(clip)])),
    parameters:Object.fromEntries(graph.parameters),
    states:Object.fromEntries([...graph.states].map(([id,state])=>[id,writeState(state)])),
    initial:document.initial,transitions:listed};
  const handle=freeze({format:GRAPH_FORMAT,signature:digest(JSON.stringify(normalized)),document:normalized});
  // The compiled clips share the frozen document, so a sample handed out can be shared too.
  for(const [id,clip] of graph.clips)clip.keys=handle.document.clips[id].keys;
  compiledGraphs.set(handle,graph);
  return handle;
}

function readParameters(compiled,parameters={}){
  only(parameters,[...compiled.parameters.keys()],'parameters');
  const out={};
  for(const [key,{default:initial,min,max}] of compiled.parameters){
    const value=parameters[key]??initial;
    if(typeof value!=='number'||!Number.isFinite(value))fail('parameters.'+key,'expected a finite number');
    out[key]=Math.min(max,Math.max(min,value));
  }
  return out;
}

function readLevel(compiled,level,path,now,latest,depth){
  only(level,depth===0?['graph','tick','state','since','fade']:['state','since','fade'],path);
  if(!compiled.states.has(level.state))fail(path+'.state','unknown state');
  if(!int(level.since,0,latest))fail(path+'.since','a state begins at or before what follows it');
  if(level.fade===null||level.fade===undefined)return {state:level.state,since:level.since,fade:null};
  if(depth>=MAX_FADE_DEPTH)fail(path+'.fade','more than '+MAX_FADE_DEPTH+' nested transitions');
  only(level.fade,['ticks','ease','from'],path+'.fade');
  const {ticks,ease:curve,from}=level.fade;
  if(!int(ticks,1,MAX_FADE_TICKS)||(curve!=='linear'&&curve!=='smooth'))fail(path+'.fade','invalid fade');
  if(now>=level.since+ticks)fail(path+'.fade','a fade that has ended is not kept');
  return {state:level.state,since:level.since,fade:{ticks,ease:curve,from:readLevel(compiled,from,path+'.fade.from',now,level.since,depth+1)}};
}
function readGraphState(graph,compiled,state){
  if(!plain(state))fail('state','expected a graph state');
  if(state.graph!==graph.signature)fail('state.graph','this state belongs to another graph');
  if(!int(state.tick,0,MAX_TICK))fail('state.tick','expected a tick');
  return readLevel(compiled,state,'state',state.tick,state.tick,0);
}
const depthOf=level=>level.fade?1+depthOf(level.fade.from):0;
const prune=(level,tick)=>!level.fade||tick>=level.since+level.fade.ticks?{state:level.state,since:level.since,fade:null}
  :{state:level.state,since:level.since,fade:{ticks:level.fade.ticks,ease:level.fade.ease,from:prune(level.fade.from,tick)}};

/** The state at tick 0: the initial state, begun at tick 0, with no fade. */
export function initialGraphState(graph){
  compiledOf(graph);
  return freeze({graph:graph.signature,tick:0,state:graph.document.initial,since:0,fade:null});
}

/**
 * The state one tick later. Transitions leaving the current state are tried
 * in document order with the parameters of that tick; the first that holds
 * starts. Nothing but the returned value remembers it.
 */
export function advanceGraph(graph,state,parameters){
  const compiled=compiledOf(graph), current=readGraphState(graph,compiled,state), values=readParameters(compiled,parameters);
  const tick=state.tick+1;
  if(tick>MAX_TICK)fail('state.tick','the clock is exhausted');
  let level=prune(current,tick);
  const elapsed=tick-level.since;
  for(const transition of compiled.outgoing.get(level.state)??[]){
    if(transition.afterTicks!==undefined&&elapsed<transition.afterTicks)continue;
    if(transition.atEnd&&elapsed<compiled.clips.get(compiled.states.get(level.state).clip).length)continue;
    if(transition.when.some(condition=>condition.above!==undefined
      ?!(values[condition.parameter]>condition.above):!(values[condition.parameter]<condition.below)))continue;
    // The first transition that holds is the one taken; with no room left to nest, it waits.
    if(transition.ticks>0&&depthOf(level)>=MAX_FADE_DEPTH)break;
    level={state:transition.to,since:tick,fade:transition.ticks>0?{ticks:transition.ticks,ease:transition.ease,from:level}:null};
    break;
  }
  return freeze({graph:graph.signature,tick,...level});
}

/**
 * The pose of a state value at its own tick. Pure: the same graph, state and
 * parameters give the same bits. With `previous`, each rotation keeps the
 * sign nearer to that pose.
 */
export function poseOf(graph,state,parameters,options={}){
  const compiled=compiledOf(graph), level=readGraphState(graph,compiled,state), values=readParameters(compiled,parameters);
  only(options,['previous'],'options');
  const sample=sampleLevel(compiled,level,state.tick,values);
  return {
    pose:blendPoses(sample.pose,[],options.previous===undefined?{}:{previous:options.previous}),
    morphs:{...sample.morphs},state:level.state,elapsed:state.tick-level.since,
    ...(level.fade&&{transition:{from:level.fade.from.state,progress:(state.tick-level.since)/level.fade.ticks}}),
  };
}

/**
 * The state at `tick` rebuilt from tick 0. `journal` lists parameter changes
 * as `{tick, parameters}` in strictly increasing ticks from 1; each holds
 * until the next.
 */
export function replayGraph(graph,journal,tick){
  if(!Array.isArray(journal)||journal.length>MAX_JOURNAL)fail('journal','expected at most '+MAX_JOURNAL+' entries');
  journal.forEach((entry,i)=>{
    only(entry,['tick','parameters'],'journal['+i+']');
    if(!int(entry.tick,1,MAX_TICK)||(i>0&&entry.tick<=journal[i-1].tick))fail('journal['+i+'].tick','entries start at tick 1 and increase strictly');
  });
  if(!int(tick,0,MAX_TICK))fail('tick','expected a tick');
  let state=initialGraphState(graph), index=0, parameters={};
  while(state.tick<tick){
    while(index<journal.length&&journal[index].tick<=state.tick+1)parameters=journal[index++].parameters;
    state=advanceGraph(graph,state,parameters);
  }
  return state;
}

/** A graph state as JSON text, checked against its graph. */
export function encodeGraphState(graph,state){
  const level=readGraphState(graph,compiledOf(graph),state);
  return JSON.stringify({graph:graph.signature,tick:state.tick,...level});
}
/** Read back a state written by `encodeGraphState`; a state of another graph is refused. */
export function decodeGraphState(graph,text){
  let value=text;
  if(typeof text==='string')try{value=JSON.parse(text);}catch{fail('state','not JSON');}
  const level=readGraphState(graph,compiledOf(graph),value);
  return freeze({graph:graph.signature,tick:value.tick,...level});
}

/** Sample one clip at an integer number of ticks since it began. */
export function samplePoseClip(rig,clip,elapsed){
  const read=readClip(clip,'clip',readRig(rig,'rig'));
  if(!int(elapsed,0,MAX_TICK))fail('elapsed','expected a number of ticks');
  const sample=sampleClip(read,elapsed);
  return {pose:blendPoses(sample.pose),morphs:{...sample.morphs}};
}

/**
 * Positions and orientations of every bone in the frame of the rig, from the
 * local pose and the rest values of the bones it does not pose.
 */
export function resolveRigPose(rig,pose){
  const bones=readRig(rig,'rig'), local=readPose(pose,'pose',bones), out={};
  for(const {name,parent,rest} of bones.values()){
    const rotation=local[name]?.rotation??rest.rotation, position=local[name]?.position??rest.position;
    if(parent===null){out[name]={rotation:[...rotation],position:[...position]};continue;}
    const above=out[parent], q=multiply(above.rotation,rotation), n=Math.hypot(...q), moved=turn(above.rotation,position);
    out[name]={rotation:q.map(v=>v/n),position:moved.map((v,i)=>v+above.position[i])};
  }
  return out;
}

/**
 * Carry a clip from one rig to a compatible one: rotations are copied bone
 * for bone, positions keep their departure from rest, scaled. Rigs whose
 * hierarchy or rest orientations differ on the bones involved are refused.
 */
export function retargetClip(clip,options){
  only(options,['from','to','map','scale'],'options');
  const source=readRig(options.from,'from'), target=readRig(options.to,'to'), read=readClip(clip,'clip',source);
  const pairs=new Map();
  if(options.map===undefined){for(const bone of source.keys())if(target.has(bone))pairs.set(bone,bone);}
  else for(const [bone,other] of entries(options.map,MAX_BONES,'map')){
    if(!source.has(bone))fail('map.'+bone,'not a bone of the source rig');
    if(!target.has(other)||[...pairs.values()].includes(other))fail('map.'+bone,'expected one distinct bone of the target rig');
    pairs.set(bone,other);
  }
  // Every posed bone and everything above it must have the same place in both rigs.
  const involved=new Set();
  for(const posed of Object.keys(read.keys[0].pose))for(let bone=posed;bone!==null&&!involved.has(bone);bone=source.get(bone).parent)involved.add(bone);
  let lengthFrom=0, lengthTo=0;
  for(const bone of involved){
    if(!pairs.has(bone))fail('map.'+bone,'no counterpart in the target rig');
    const a=source.get(bone), b=target.get(pairs.get(bone));
    if((a.parent===null)!==(b.parent===null)||(a.parent!==null&&pairs.get(a.parent)!==b.parent))
      fail('map.'+bone,'its parent is not the counterpart of the source parent');
    if(Math.abs(dot4(a.rest.rotation,b.rest.rotation))<1-1e-9)fail('map.'+bone,'rest orientation differs between the rigs');
    lengthFrom+=Math.hypot(...a.rest.position);lengthTo+=Math.hypot(...b.rest.position);
  }
  const scale=options.scale??(lengthFrom>0&&lengthTo>0?lengthTo/lengthFrom:1);
  if(!finite(scale,1e-6,1e6))fail('options.scale','expected a positive scale');
  const keys=read.keys.map(({tick,pose,morphs})=>({tick,morphs,pose:Object.fromEntries(Object.entries(pose).map(([bone,value])=>{
    const a=source.get(bone).rest.position, b=target.get(pairs.get(bone)).rest.position;
    return [pairs.get(bone),{...(value.rotation&&{rotation:value.rotation}),
      ...(value.position&&{position:value.position.map((v,i)=>b[i]+(v-a[i])*scale)})}];
  }))}));
  return {clip:{length:read.length,loop:read.loop,keys},scale};
}
