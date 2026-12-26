// An animation graph on an explicit integer tick clock, without a renderer:
// states that play clips or blend them along one or two axes, their gaits
// matched in phase when asked, and transitions on parameters, events and
// time. The graph keeps nothing: its whole memory is one small JSON value that
// the host owns. Rigs, clips and retargeting are in pose-rig.js.
import {COORDINATE_LIMIT, nearerSigns} from './pose-blend.js';
import {compileClip, entries, fail, finite, int, layoutOf, localTick, MAX_TICK, mixRows, named, only, plain, poseOfRow, readClip, readMorphs,
  readPose, readRig, rowOf, sampleRows, writeClip, writeRig} from './pose-rig.js';
export {MAX_CLIP_KEYS, MAX_CLIP_TICKS, MAX_MARKS, MAX_MORPHS, MAX_TICK, resolveRigPose, retargetClip, retargetMotion, samplePoseClip} from './pose-rig.js';

export const GRAPH_FORMAT='this.pose-graph/1';
export const MAX_CLIPS=64, MAX_PARAMETERS=32, MAX_EVENTS=32, MAX_STATES=64, MAX_TRANSITIONS=256, MAX_CONDITIONS=8, MAX_BLEND_SAMPLES=32, MAX_GRID=8,
  MAX_FADE_TICKS=3600, MAX_FADE_DEPTH=4, MAX_SMOOTH_TICKS=3600, MAX_JOURNAL=65536;

const freeze=value=>{
  if(value!==null&&typeof value==='object'&&!Object.isFrozen(value)){Object.freeze(value);Object.values(value).forEach(freeze);}
  return value;
};
// An identity against mix-ups (a state handed to another graph), not a security digest.
const digest=text=>{
  let a=0x811c9dc5, b=0x9747b28c;
  for(let i=0;i<text.length;i++){const c=text.charCodeAt(i);a=Math.imul(a^c,0x01000193);b=Math.imul(b^c,0x5bd1e995);b^=b>>>13;}
  return (a>>>0).toString(16).padStart(8,'0')+(b>>>0).toString(16).padStart(8,'0');
};

// Index of the lower neighbour and the weight of the upper one, clamped to the axis.
function along(axis,value){
  let upper=axis.findIndex(at=>at>=value);
  if(upper===-1)upper=axis.length-1;
  if(upper===0)return [0,0];
  return [upper-1,Math.max(0,Math.min(1,(value-axis[upper-1])/(axis[upper]-axis[upper-1])))];
}

// Twice the signed area of a triangle: positive when a, b, c turn from x toward y.
const area=(a,b,c)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
/**
 * The Delaunay triangles of points that are few: every triple whose circle
 * holds no other point, in lexical order, unless it lies over one already
 * taken, which settles four points on a circle. Then the edges of the outline.
 */
function triangulate(points,path){
  const n=points.length, span=Math.max(...[0,1].map(k=>Math.max(...points.map(p=>p[k]))-Math.min(...points.map(p=>p[k])))), flat=1e-9*span*span, triangles=[];
  // Two triangles are apart when an edge of one has the other wholly on its outer side.
  const apart=(s,t)=>[0,1,2].some(k=>t.every(i=>area(points[s[k]],points[s[(k+1)%3]],points[i])<=flat));
  for(let i=0;i<n;i++)for(let j=i+1;j<n;j++)for(let k=j+1;k<n;k++){
    const turned=area(points[i],points[j],points[k]);
    if(Math.abs(turned)<=flat)continue;
    const triangle=turned>0?[i,j,k]:[i,k,j], [a,b,c]=triangle.map(at=>points[at]);
    const holds=points.some((p,at)=>{
      if(triangle.includes(at))return false;
      const [d,e,f]=[a,b,c].map(q=>[q[0]-p[0],q[1]-p[1]]), square=v=>v[0]*v[0]+v[1]*v[1];
      return square(d)*(e[0]*f[1]-e[1]*f[0])-square(e)*(d[0]*f[1]-d[1]*f[0])+square(f)*(d[0]*e[1]-d[1]*e[0])>flat*span*span;
    });
    if(!holds&&triangles.every(taken=>apart(taken,triangle)||apart(triangle,taken)))triangles.push(triangle);
  }
  // An edge that one triangle alone has is on the outline.
  const edges=triangles.flatMap(([a,b,c])=>[[a,b],[b,c],[c,a]]), outline=edges.filter(([a,b])=>!edges.some(([c,d])=>a===d&&b===c));
  const covered=triangles.reduce((sum,[a,b,c])=>sum+area(points[a],points[b],points[c]),0), enclosed=outline.reduce((sum,[a,b])=>sum+points[a][0]*points[b][1]-points[b][0]*points[a][1],0);
  if(!triangles.length||new Set(triangles.flat()).size!==n||Math.abs(covered-enclosed)>1e-6*span*span)fail(path,'the samples are too close to one line, or to each other');
  return {triangles,outline};
}
/** Which samples make up a place among scattered ones, and how much of each; the nearest place of the outline from outside. */
function among({points,triangles,outline},x,y){
  const exact=points.findIndex(p=>p[0]===x&&p[1]===y);
  if(exact>=0)return [[exact,1]];
  const at=[x,y];
  let best=-Infinity, found;
  for(const triangle of triangles){
    const [a,b,c]=triangle.map(i=>points[i]), whole=area(a,b,c), parts=[area(at,b,c)/whole,area(a,at,c)/whole,area(a,b,at)/whole], least=Math.min(...parts);
    if(least>best){best=least;found=triangle.map((i,k)=>[i,parts[k]]);}
  }
  if(best<-1e-9){
    let nearest=Infinity;
    for(const [i,j] of outline){
      const a=points[i], b=points[j], d=[b[0]-a[0],b[1]-a[1]], t=Math.min(1,Math.max(0,((x-a[0])*d[0]+(y-a[1])*d[1])/(d[0]*d[0]+d[1]*d[1])));
      const off=[a[0]+t*d[0]-x,a[1]+t*d[1]-y], distance=off[0]*off[0]+off[1]*off[1];
      if(distance<nearest){nearest=distance;found=[[i,1-t],[j,t]];}
    }
  }
  // In the order of the document, so that both triangles of a shared edge blend it alike.
  found=found.filter(([,part])=>part>0).sort((a,b)=>a[0]-b[0]);
  const total=found.reduce((sum,[,part])=>sum+part,0);
  return found.map(([i,part])=>[i,part/total]);
}

/** The clips a state plays with these parameters, and how much of each. */
function mixtureOf(state,values){
  if(state.kind==='clip')return [[state.clip,1]];
  if(state.kind==='blend'){const [i,w]=along(state.at,values[state.parameter]);return w===0?[[state.clips[i],1]]:[[state.clips[i],1-w],[state.clips[i+1],w]];}
  if(state.kind==='space')return among(state,values[state.parameters[0]],values[state.parameters[1]]).map(([i,part])=>[state.clips[i],part]);
  const [i,wx]=along(state.xs,values[state.parameters[0]]), [j,wy]=along(state.ys,values[state.parameters[1]]);
  return [[j,1-wy],[j+1,wy]].flatMap(([r,part])=>part===0?[]:wx===0?[[state.rows[r][i],part]]:[[state.rows[r][i],part*(1-wx)],[state.rows[r][i+1],part*wx]]);
}
// Rows to work in, by depth: a sample is copied out before anything else runs.
const scratch=(compiled,k)=>compiled.scratch[k]??=new Float64Array(compiled.layout.width);

/** The row of a state `elapsed` ticks after it began, or at `phase` of a cycle when its clips are matched. */
function sampleState(compiled,state,elapsed,phase,values,out,depth,used){
  const {turns}=compiled.layout;
  const clip=(id,into)=>{const each=compiled.clips.get(id);used?.add(each);sampleRows(into,each,state.sync?phase*each.length:localTick(each,elapsed),turns);};
  const other=scratch(compiled,depth);
  if(state.kind==='clip')return clip(state.clip,out);
  if(state.kind==='blend'){
    const [i,w]=along(state.at,values[state.parameter]);
    clip(state.clips[i],out);
    if(w>0){clip(state.clips[i+1],other);mixRows(out,out,other,w,turns);}
    return;
  }
  if(state.kind==='space'){
    // Each sample joins the ones before it with its share of what is there so far.
    let sum=0;
    for(const [i,part] of among(state,values[state.parameters[0]],values[state.parameters[1]])){
      if(sum===0)clip(state.clips[i],out);else{clip(state.clips[i],other);mixRows(out,out,other,part/(sum+part),turns);}
      sum+=part;
    }
    return;
  }
  // Two axes on a grid: along x in the two neighbouring rows, then along y between them.
  const [i,wx]=along(state.xs,values[state.parameters[0]]), [j,wy]=along(state.ys,values[state.parameters[1]]);
  const line=(r,into)=>{clip(state.rows[r][i],into);if(wx>0){clip(state.rows[r][i+1],other);mixRows(into,into,other,wx,turns);}};
  line(j,out);
  if(wy>0){const upper=scratch(compiled,depth+1);line(j+1,upper);mixRows(out,out,upper,wy,turns);}
}

const ease=(kind,t)=>kind==='smooth'?t*t*(3-2*t):t;
function sampleLevel(compiled,level,tick,values,out,depth,used){
  const fading=level.fade&&tick<level.since+level.fade.ticks, progress=fading?ease(level.fade.ease,(tick-level.since)/level.fade.ticks):1;
  const own=into=>sampleState(compiled,compiled.states.get(level.state),tick-level.since,level.phase,values,into,depth,used);
  if(!fading)return own(out);
  const {from,frozen}=level.fade, before=progress<=0?out:scratch(compiled,depth+2);
  if(from)sampleLevel(compiled,from,tick,values,before,depth+3,used);
  else{before.set(rowOf(compiled.layout,frozen.pose,frozen.morphs));used?.add({morphs:Object.keys(frozen.morphs)});}
  // On its first tick a fade is what it leaves, and nothing of the state it goes to.
  if(progress>0){own(out);mixRows(out,before,out,progress,compiled.layout.turns);}
}
function sample(compiled,level,tick,values){
  const {layout}=compiled, row=scratch(compiled,0), used=layout.morphs.length?new Set():null;
  sampleLevel(compiled,level,tick,values,row,1,used);
  if(!used)return {pose:poseOfRow(layout,row),morphs:{}};
  const weighed=new Set([...used].flatMap(clip=>clip.morphs));
  return {pose:poseOfRow(layout,row),morphs:Object.fromEntries(layout.morphs.flatMap((name,i)=>weighed.has(name)?[[name,row[layout.size+i]]]:[]))};
}

function readState(state,path,graph){
  only(state,['clip','blend','grid','space'],path);
  const kinds=['clip','blend','grid','space'].filter(kind=>state[kind]!==undefined);
  if(kinds.length!==1)fail(path,'expected exactly one of clip, blend, grid or space');
  const clip=(value,at)=>{if(!named(value)||!graph.clips.has(value))fail(at,'unknown clip');return value;};
  const parameter=(value,at)=>{if(!named(value)||!graph.parameters.has(value))fail(at,'unknown parameter');return value;};
  const two=(values,at)=>{
    if(!Array.isArray(values)||values.length!==2||values[0]===values[1])fail(at,'expected two distinct parameters');
    return values.map((value,i)=>parameter(value,at+'['+i+']'));
  };
  const axis=(values,at,max)=>{
    if(!Array.isArray(values)||values.length<2||values.length>max||
      values.some((v,i)=>!finite(v,-COORDINATE_LIMIT,COORDINATE_LIMIT)||(i>0&&!(v>values[i-1]))))fail(at,'expected 2 to '+max+' strictly increasing values');
    return [...values];
  };
  // Clips that are matched go round together: each must be a cycle.
  const matched=(body,at,clips)=>{
    if(body.sync===undefined)return {};
    if(typeof body.sync!=='boolean')fail(at+'.sync','expected a boolean');
    const open=clips.find(id=>!graph.clips.get(id).loop);
    if(body.sync&&open!==undefined)fail(at+'.sync','clip '+open+' does not loop, so it has no phase to match');
    return body.sync?{sync:true}:{};
  };
  if(state.clip!==undefined)return {kind:'clip',clip:clip(state.clip,path+'.clip'),clips:[state.clip]};
  if(state.blend!==undefined){
    const at=path+'.blend';
    only(state.blend,['parameter','samples','sync'],at);
    const samples=state.blend.samples;
    if(!Array.isArray(samples))fail(at+'.samples','expected a list of samples');
    samples.forEach((sample,i)=>only(sample,['at','clip'],at+'.samples['+i+']'));
    const positions=axis(samples.map(sample=>sample.at),at+'.samples',MAX_BLEND_SAMPLES), clips=samples.map((sample,i)=>clip(sample.clip,at+'.samples['+i+'].clip'));
    return {kind:'blend',parameter:parameter(state.blend.parameter,at+'.parameter'),at:positions,clips,...matched(state.blend,at,clips)};
  }
  if(state.space!==undefined){
    const at=path+'.space';
    only(state.space,['parameters','samples','sync'],at);
    const parameters=two(state.space.parameters,at+'.parameters'), {samples}=state.space;
    if(!Array.isArray(samples)||samples.length<3||samples.length>MAX_BLEND_SAMPLES)fail(at+'.samples','expected 3 to '+MAX_BLEND_SAMPLES+' samples');
    const points=samples.map((sample,i)=>{
      only(sample,['at','clip'],at+'.samples['+i+']');
      if(!Array.isArray(sample.at)||sample.at.length!==2||sample.at.some(v=>!finite(v,-COORDINATE_LIMIT,COORDINATE_LIMIT)))fail(at+'.samples['+i+'].at','expected a bounded place on both axes');
      return [...sample.at];
    }), clips=samples.map((sample,i)=>clip(sample.clip,at+'.samples['+i+'].clip'));
    return {kind:'space',parameters,points,clips,...triangulate(points,at+'.samples'),...matched(state.space,at,clips)};
  }
  const at=path+'.grid', grid=state.grid;
  only(grid,['parameters','xs','ys','clips','sync'],at);
  const parameters=two(grid.parameters,at+'.parameters'), xs=axis(grid.xs,at+'.xs',MAX_GRID), ys=axis(grid.ys,at+'.ys',MAX_GRID);
  if(!Array.isArray(grid.clips)||grid.clips.length!==ys.length||grid.clips.some(row=>!Array.isArray(row)||row.length!==xs.length))
    fail(at+'.clips','expected one row per y value, each with one clip per x value');
  const rows=grid.clips.map((row,j)=>row.map((value,i)=>clip(value,at+'.clips['+j+']['+i+']')));
  return {kind:'grid',parameters,xs,ys,rows,clips:rows.flat(),...matched(grid,at,rows.flat())};
}
const syncOf=state=>state.sync?{sync:true}:{};
const writeState=state=>state.kind==='clip'?{clip:state.clip}
  :state.kind==='blend'?{blend:{parameter:state.parameter,samples:state.at.map((at,i)=>({at,clip:state.clips[i]})),...syncOf(state)}}
  :state.kind==='space'?{space:{parameters:state.parameters,samples:state.points.map((at,i)=>({at,clip:state.clips[i]})),...syncOf(state)}}
  :{grid:{parameters:state.parameters,xs:state.xs,ys:state.ys,clips:state.rows,...syncOf(state)}};

function readTransition(transition,path,graph){
  only(transition,['from','to','ticks','ease','when','afterTicks','atEnd','restart','freeze'],path);
  const {from,to,ticks,ease:curve='linear',when=[],afterTicks,atEnd,restart,freeze:still}=transition;
  if(from!=='*'&&!graph.states.has(from))fail(path+'.from','unknown state');
  if(!graph.states.has(to))fail(path+'.to','unknown state');
  if(restart!==undefined&&(restart!==true||(from!==to&&from!=='*')))fail(path+'.restart','only a transition into the state it is in starts it again');
  if(from===to&&!restart)fail(path+'.to','a transition leaves its state');
  if(!int(ticks,0,MAX_FADE_TICKS))fail(path+'.ticks','expected 0 to '+MAX_FADE_TICKS+' ticks');
  if(curve!=='linear'&&curve!=='smooth')fail(path+'.ease','expected linear or smooth');
  if(still!==undefined&&(still!==true||ticks===0))fail(path+'.freeze','only a fade has a source to freeze');
  if(!Array.isArray(when)||when.length>MAX_CONDITIONS)fail(path+'.when','expected at most '+MAX_CONDITIONS+' conditions');
  const conditions=when.map((condition,i)=>{
    const at=path+'.when['+i+']';
    if(plain(condition)&&condition.event!==undefined){
      only(condition,['event'],at);
      if(!graph.events.has(condition.event))fail(at+'.event','unknown event');
      return {event:condition.event};
    }
    only(condition,['parameter','above','below'],at);
    if(!graph.parameters.has(condition.parameter))fail(at+'.parameter','unknown parameter');
    const sides=['above','below'].filter(side=>condition[side]!==undefined);
    if(sides.length!==1||!finite(condition[sides[0]],-COORDINATE_LIMIT,COORDINATE_LIMIT))fail(at,'expected exactly one finite bound, above or below');
    return {parameter:condition.parameter,[sides[0]]:condition[sides[0]]};
  });
  if(afterTicks!==undefined&&!int(afterTicks,0,MAX_TICK))fail(path+'.afterTicks','expected a number of ticks');
  if(atEnd!==undefined){
    const source=graph.states.get(from);
    if(atEnd!==true||source?.kind!=='clip'||graph.clips.get(source.clip).loop)fail(path+'.atEnd','only a state playing one clip that does not loop has an end');
  }
  // Without a condition a transition would fire on the tick after its state began.
  if(conditions.length===0&&afterTicks===undefined&&atEnd===undefined)fail(path,'a transition needs a condition');
  return {from,to,ticks,ease:curve,when:conditions,...(afterTicks!==undefined&&{afterTicks}),...(atEnd&&{atEnd:true}),...(restart&&{restart:true}),...(still&&{freeze:true})};
}

const compiledGraphs=new WeakMap();
const compiledOf=graph=>compiledGraphs.get(graph)??fail('graph','not a graph returned by admitPoseGraph');

/**
 * Check a graph document once and return a frozen handle. Every refusal is a
 * RangeError that names the offending path.
 */
export function admitPoseGraph(document){
  only(document,['format','rig','clips','parameters','events','states','initial','transitions'],'graph');
  if(document.format!==GRAPH_FORMAT)fail('graph.format','expected '+GRAPH_FORMAT);
  const bones=readRig(document.rig,'graph.rig'), graph={bones,clips:new Map(),parameters:new Map(),events:new Set(),states:new Map(),outgoing:new Map(),scratch:[]};
  const clips=entries(document.clips,MAX_CLIPS,'graph.clips');
  if(clips.length<1)fail('graph.clips','expected at least one clip');
  for(const [id,clip] of clips)graph.clips.set(id,readClip(clip,'graph.clips.'+id,bones));
  for(const [id,parameter] of entries(document.parameters??{},MAX_PARAMETERS,'graph.parameters')){
    const at='graph.parameters.'+id;
    only(parameter,['default','min','max','smooth'],at);
    const {min,max,smooth}=parameter, initial=parameter.default;
    if(!finite(min,-COORDINATE_LIMIT,COORDINATE_LIMIT)||!finite(max,min,COORDINATE_LIMIT)||!finite(initial,min,max))
      fail(at,'expected finite min <= default <= max');
    if(smooth!==undefined&&!int(smooth,2,MAX_SMOOTH_TICKS))fail(at+'.smooth','expected 2 to '+MAX_SMOOTH_TICKS+' ticks');
    graph.parameters.set(id,{default:initial,min,max,...(smooth!==undefined&&{smooth})});
  }
  const events=document.events??[];
  if(!Array.isArray(events)||events.length>MAX_EVENTS||!events.every(named)||new Set(events).size!==events.length)fail('graph.events','expected at most '+MAX_EVENTS+' distinct names');
  for(const event of events)graph.events.add(event);
  const states=entries(document.states,MAX_STATES,'graph.states');
  if(states.length<1)fail('graph.states','expected at least one state');
  let shape;
  for(const [id,state] of states){
    if(id==='*')fail('graph.states.*','that name stands for any state');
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
  // In document order for every state, the ones from any state in their place.
  for(const id of graph.states.keys())graph.outgoing.set(id,listed.filter(({from,to,restart})=>from===id||(from==='*'&&(to!==id||restart))));
  const normalized={format:GRAPH_FORMAT,rig:writeRig(bones),
    clips:Object.fromEntries([...graph.clips].map(([id,clip])=>[id,writeClip(clip)])),
    parameters:Object.fromEntries(graph.parameters),...(events.length&&{events:[...events]}),
    states:Object.fromEntries([...graph.states].map(([id,state])=>[id,writeState(state)])),
    initial:document.initial,transitions:listed};
  const handle=freeze({format:GRAPH_FORMAT,signature:digest(JSON.stringify(normalized)),document:normalized});
  const played=new Set([...graph.states.values()].flatMap(state=>state.clips)), first=graph.clips.get([...played][0]);
  graph.layout=layoutOf(bones,first.keys[0].pose,[...new Set([...played].flatMap(id=>Object.keys(graph.clips.get(id).keys[0].morphs)))]);
  graph.shape=first.shape;
  // Characters sharing the graph can ask for the same clip at the same tick.
  // Split at most 128 rows and 1 MiB of sample data between the played clips.
  const slots=graph.layout.turns?Math.floor(Math.min(128,1024*1024/(8*graph.layout.width))/played.size):0;
  for(const id of played)graph.clips.set(id,compileClip(graph.clips.get(id),graph.layout,slots));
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
const smoothedNames=compiled=>[...compiled.parameters].filter(([,{smooth}])=>smooth!==undefined).map(([key])=>key);

function readFrozen(compiled,frozen,path){
  only(frozen,['pose','morphs'],path);
  const pose=readPose(frozen.pose,path+'.pose',compiled.bones), {layout}=compiled;
  if(Object.keys(pose).length!==layout.places.length||layout.places.some(place=>['rotation','position','scale'].some(channel=>!pose[place.name]?.[channel]!==(place[channel]<0))))
    fail(path+'.pose','expected the bones and channels of the graph');
  const morphs=readMorphs(frozen.morphs,path+'.morphs');
  for(const name of Object.keys(morphs))if(!layout.morphs.includes(name))fail(path+'.morphs.'+name,'no clip of the graph weighs it');
  return {pose,morphs};
}
function readLevel(compiled,level,path,now,latest,depth){
  const smoothed=depth===0?smoothedNames(compiled):[], matched=compiled.states.get(level?.state)?.sync;
  only(level,[...(depth===0?['graph','tick']:[]),'state','since',...(matched?['phase']:[]),'fade',...(smoothed.length?['smoothed']:[])],path);
  if(!compiled.states.has(level.state))fail(path+'.state','unknown state');
  if(!int(level.since,0,latest))fail(path+'.since','a state begins at or before what follows it');
  if(matched&&(!finite(level.phase,0,1)||level.phase===1))fail(path+'.phase','expected a part of a cycle, 0 to 1');
  const own={state:level.state,since:level.since,...(matched&&{phase:level.phase})};
  if(smoothed.length){
    only(level.smoothed,smoothed,path+'.smoothed');
    own.smoothed=Object.fromEntries(smoothed.map(key=>{
      const {min,max}=compiled.parameters.get(key), value=level.smoothed[key];
      return finite(value,min,max)?[key,value]:fail(path+'.smoothed.'+key,'expected a value within its range');
    }));
  }
  if(level.fade===null||level.fade===undefined)return {...own,fade:null};
  if(depth>=MAX_FADE_DEPTH)fail(path+'.fade','more than '+MAX_FADE_DEPTH+' nested transitions');
  only(level.fade,['ticks','ease',level.fade.frozen===undefined?'from':'frozen'],path+'.fade');
  const {ticks,ease:curve,from,frozen}=level.fade;
  if(!int(ticks,1,MAX_FADE_TICKS)||(curve!=='linear'&&curve!=='smooth'))fail(path+'.fade','invalid fade');
  if(now>=level.since+ticks)fail(path+'.fade','a fade that has ended is not kept');
  return {...own,fade:{ticks,ease:curve,...(frozen===undefined?{from:readLevel(compiled,from,path+'.fade.from',now,level.since,depth+1)}:{frozen:readFrozen(compiled,frozen,path+'.fade.frozen')})}};
}
function readGraphState(graph,compiled,state){
  if(!plain(state))fail('state','expected a graph state');
  if(state.graph!==graph.signature)fail('state.graph','this state belongs to another graph');
  if(!int(state.tick,0,MAX_TICK))fail('state.tick','expected a tick');
  return readLevel(compiled,state,'state',state.tick,state.tick,0);
}
const depthOf=level=>level.fade?.from?1+depthOf(level.fade.from):level.fade?1:0;
/** One tick later: fades that end are dropped with all they held, and every matched state goes on in its cycle. */
function carry(compiled,level,tick,values){
  const {state,since,phase,fade}=level, own={state,since};
  if(phase!==undefined){
    // The cycle of a mixture lasts the mean of its clips' cycles, by their shares.
    const cycle=mixtureOf(compiled.states.get(state),values).reduce((sum,[clip,part])=>sum+part*compiled.clips.get(clip).length,0), next=phase+1/cycle;
    own.phase=next>=1?next-Math.floor(next):next;
  }
  return !fade||tick>=since+fade.ticks?{...own,fade:null}:{...own,fade:{ticks:fade.ticks,ease:fade.ease,...(fade.from?{from:carry(compiled,fade.from,tick,values)}:{frozen:fade.frozen})}};
}
const written=(graph,tick,{smoothed,...level})=>({graph:graph.signature,tick,...level,...(smoothed&&{smoothed})});

/** The state at tick 0: the initial state, begun at tick 0, with no fade. */
export function initialGraphState(graph){
  const compiled=compiledOf(graph), state=graph.document.initial, names=smoothedNames(compiled);
  return freeze({graph:graph.signature,tick:0,state,since:0,...(compiled.states.get(state).sync&&{phase:0}),fade:null,
    ...(names.length&&{smoothed:Object.fromEntries(names.map(key=>[key,compiled.parameters.get(key).default]))})});
}

/**
 * The state one tick later. Transitions leaving the current state are tried
 * in document order with the parameters and the events of that tick; the
 * first that holds starts. Nothing but the returned value remembers it.
 */
export function advanceGraph(graph,state,parameters,events=[]){
  const compiled=compiledOf(graph), current=readGraphState(graph,compiled,state), values=readParameters(compiled,parameters);
  if(!Array.isArray(events)||events.length>MAX_EVENTS)fail('events','expected at most '+MAX_EVENTS+' names');
  for(const event of events)if(!compiled.events.has(event))fail('events.'+String(event),'unknown event');
  const tick=state.tick+1;
  if(tick>MAX_TICK)fail('state.tick','the clock is exhausted');
  for(const key of Object.keys(current.smoothed??{})){
    // Each tick covers one part in `smooth` of the way that is left, and lands when next to nothing is.
    const {min,max,smooth}=compiled.parameters.get(key), goal=values[key], next=current.smoothed[key]+(goal-current.smoothed[key])/smooth;
    values[key]=Math.abs(goal-next)<=1e-9*(max-min)?goal:next;
  }
  let level=carry(compiled,current,tick,values);
  const elapsed=tick-level.since;
  for(const transition of compiled.outgoing.get(level.state)){
    if(transition.afterTicks!==undefined&&elapsed<transition.afterTicks)continue;
    if(transition.atEnd&&elapsed<compiled.clips.get(compiled.states.get(level.state).clip).length)continue;
    if(transition.when.some(condition=>condition.event!==undefined?!events.includes(condition.event):condition.above!==undefined
      ?!(values[condition.parameter]>condition.above):!(values[condition.parameter]<condition.below)))continue;
    // The first that holds is the one taken. Where fades are nested as deep as they may be, or when it asks for it, it
    // starts from the pose of this tick, held still, instead of from states that go on.
    const source=transition.ticks===0?null:transition.freeze||depthOf(level)>=MAX_FADE_DEPTH?{frozen:sample(compiled,level,tick,values)}:{from:level};
    level={state:transition.to,since:tick,...(compiled.states.get(transition.to).sync&&{phase:0}),fade:source&&{ticks:transition.ticks,ease:transition.ease,...source}};
    break;
  }
  return freeze(written(graph,tick,current.smoothed?{...level,smoothed:Object.fromEntries(Object.keys(current.smoothed).map(key=>[key,values[key]]))}:level));
}

/**
 * The pose of a state value at its own tick. Pure: the same graph, state and
 * parameters give the same bits. With `previous`, each rotation keeps the
 * sign nearer to that pose. A smoothed parameter is the one of the state.
 */
export function poseOf(graph,state,parameters,options={}){
  const compiled=compiledOf(graph), level=readGraphState(graph,compiled,state), values={...readParameters(compiled,parameters),...level.smoothed};
  only(options,['previous'],'options');
  const {pose,morphs}=sample(compiled,level,state.tick,values);
  return {
    pose:options.previous===undefined?pose:nearerSigns(pose,options.previous),
    morphs,state:level.state,elapsed:state.tick-level.since,
    ...(level.fade&&{transition:{from:level.fade.from?.state??null,progress:(state.tick-level.since)/level.fade.ticks}}),
  };
}

/**
 * The state at `tick` rebuilt from tick 0. `journal` lists what the host gave
 * as `{tick, parameters?, events?}` in strictly increasing ticks from 1:
 * parameters hold until the next entry that has some, events are of their
 * tick alone.
 */
export function replayGraph(graph,journal,tick){
  if(!Array.isArray(journal)||journal.length>MAX_JOURNAL)fail('journal','expected at most '+MAX_JOURNAL+' entries');
  journal.forEach((entry,i)=>{
    only(entry,['tick','parameters','events'],'journal['+i+']');
    if(!int(entry.tick,1,MAX_TICK)||(i>0&&entry.tick<=journal[i-1].tick))fail('journal['+i+'].tick','entries start at tick 1 and increase strictly');
  });
  if(!int(tick,0,MAX_TICK))fail('tick','expected a tick');
  let state=initialGraphState(graph), index=0, parameters={};
  while(state.tick<tick){
    let events=[];
    if(journal[index]?.tick===state.tick+1){const entry=journal[index++];parameters=entry.parameters??parameters;events=entry.events??[];}
    state=advanceGraph(graph,state,parameters,events);
  }
  return state;
}

/** A graph state as JSON text, checked against its graph. */
export function encodeGraphState(graph,state){
  return JSON.stringify(written(graph,state?.tick,readGraphState(graph,compiledOf(graph),state)));
}
/** Read back a state written by `encodeGraphState`; a state of another graph is refused. */
export function decodeGraphState(graph,text){
  let value=text;
  if(typeof text==='string')try{value=JSON.parse(text);}catch{fail('state','not JSON');}
  return freeze(written(graph,value?.tick,readGraphState(graph,compiledOf(graph),value)));
}
