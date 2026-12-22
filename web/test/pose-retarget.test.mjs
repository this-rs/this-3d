import test from 'node:test';
import {deepEqual, equal, ok, throws} from 'node:assert/strict';
import {GRAPH_FORMAT, admitPoseGraph, advanceGraph, initialGraphState, poseOf, resolveRigPose, retargetClip, retargetMotion, samplePoseClip} from '@this-rs/3d/pose-graph';
import {applied, dice, matrixOf, near, product, quaternionOf, transpose, turning} from './fixtures/turns.mjs';

const {between,direction}=dice(323);
const plus=(a,b,k=1)=>a.map((v,i)=>v+k*b[i]), minus=(a,b)=>a.map((v,i)=>v-b[i]), size=a=>Math.hypot(...a), unit=a=>a.map(v=>v/size(a));
const IDENTITY=[[1,0,0],[0,1,0],[0,0,1]], anyTurn=(limit=3)=>turning(direction(),between(-limit,limit));

// A figure is where its joints rest and how each part has turned since, both in the frame of the figure. That says nothing of how
// a rig describes it: its bones may have any axes. `rigOf` writes one description, `clipOf` the motion in it.
const BODY=[['pelvis',null,[0,1,0]],['spine','pelvis',[0,1.2,0]],['chest','spine',[0,1.45,.02]],['head','chest',[0,1.7,.03]],
  ['armL','chest',[.2,1.45,0]],['foreL','armL',[.48,1.45,0]],['handL','foreL',[.74,1.45,.01]],['armR','chest',[-.2,1.45,0]],['foreR','armR',[-.48,1.45,0]],['handR','foreR',[-.74,1.45,.01]],
  ['thighL','pelvis',[.1,.95,0]],['shinL','thighL',[.1,.5,.02]],['footL','shinL',[.1,.08,0]],['thighR','pelvis',[-.1,.95,0]],['shinR','thighR',[-.1,.5,.02]],['footR','shinR',[-.1,.08,0]]]
  .map(([name,parent,at])=>({name,parent,at}));
const axesOf=body=>Object.fromEntries(body.map(({name})=>[name,anyTurn()]));
const rigOf=(body,axes,rename=name=>name)=>({bones:body.map(({name,parent,at})=>{
  const over=parent===null?null:body.find(bone=>bone.name===parent), frame=over?transpose(axes[parent]):IDENTITY;
  return {name:rename(name),...(over&&{parent:rename(parent)}),rest:{rotation:quaternionOf(product(frame,axes[name])),position:applied(frame,over?minus(at,over.at):at)}};
})});
/** Where the joints are when every part has turned by `turned[name]`, the root moved by `moved` and `slid` bones slid under their parent. */
const standing=(body,turned,moved,slid={})=>{
  const out={};
  for(const {name,parent,at} of body){
    const over=parent===null?null:body.find(bone=>bone.name===parent);
    out[name]=over?plus(out[parent],applied(turned[parent],plus(minus(at,over.at),slid[name]??[0,0,0]))):plus(at,moved);
  }
  return out;
};
const clipOf=(body,axes,frames,length,loop=false)=>({length,loop,keys:frames.map(({tick,turned,moved,slid={}})=>({tick,pose:Object.fromEntries(body.map(({name,parent,at})=>{
  const over=parent===null?null:body.find(bone=>bone.name===parent), frame=over?transpose(product(turned[parent],axes[parent])):IDENTITY, still=over?transpose(axes[parent]):IDENTITY;
  return [name,{rotation:quaternionOf(product(frame,product(turned[name],axes[name]))),
    ...((!over||name in (frames[0].slid??{}))&&{position:over?applied(still,plus(minus(at,over.at),slid[name])):plus(at,moved)})}];
}))}))});
const dance=(ticks,{slides=false}={})=>ticks.map(tick=>({tick,moved:tick?[between(-.5,.5),between(-.2,.2),between(-.5,.5)]:[0,0,0],
  turned:Object.fromEntries(BODY.map(({name})=>[name,anyTurn(1.2)])),...(slides&&{slid:{head:[between(-.05,.05),between(-.05,.05),between(-.05,.05)]}})}));
const at=(rig,clip,tick)=>resolveRigPose(rig,samplePoseClip(rig,clip,tick).pose);

test('the same figure told with other axes, other names and more bones moves the same: every joint and every part, on every key',()=>{
  for(let trial=0;trial<20;trial++){
    const from=axesOf(BODY), frames=dance([0,7,16,30],{slides:trial%2===1}), source=rigOf(BODY,from), clip=clipOf(BODY,from,frames,30);
    // The target has a root of its own over the pelvis and a bone in the middle of each upper arm; neither is in the map.
    const finer=[{name:'hub',parent:null,at:[.3,0,-.2]},...BODY.flatMap(bone=>bone.name==='foreL'||bone.name==='foreR'
      ?[{name:'mid'+bone.name,parent:bone.parent,at:BODY.find(({name})=>name===bone.parent).at.map((v,i)=>(v+bone.at[i])/2)},{...bone,parent:'mid'+bone.name}]
      :[{...bone,parent:bone.parent??'hub'}])];
    const to=axesOf(finer), target=rigOf(finer,to,name=>'mixamo:'+name), map=Object.fromEntries(BODY.map(({name})=>[name,'mixamo:'+name]));
    for(const align of [true,false]){
      const carried=retargetMotion(clip,{from:source,to:target,map,align});
      near([carried.scale],[1],1e-12,'the scale');
      deepEqual([carried.missed,carried.clip.keys.map(key=>key.tick)],[[],[0,7,16,30]]);
      for(const {tick,turned,moved,slid} of frames){
        const joints=standing(BODY,turned,moved,slid), seen=at(target,carried.clip,tick), own=at(source,clip,tick);
        for(const {name} of BODY){
          near(own[name].position,joints[name],1e-9,`trial ${trial}, the source's ${name}`);
          near(seen['mixamo:'+name].position,joints[name],1e-9,`trial ${trial}, align ${align}, tick ${tick}, ${name} is`);
          near(matrixOf(seen['mixamo:'+name].rotation).flat(),product(turned[name],to[name]).flat(),1e-9,`trial ${trial}, tick ${tick}, ${name} faces`);
        }
      }
    }
    // Compatible rigs or not, `retargetClip` refuses this one rather than bend it.
    throws(()=>retargetClip(clip,{from:source,to:target,map}),/its parent is not the counterpart|rest orientation differs/);
  }
});

// The body with other lengths: each limb keeps its direction and takes a factor of its own.
const stretched=factors=>{
  const out=[];
  for(const {name,parent,at} of BODY){
    const over=parent===null?null:BODY.find(bone=>bone.name===parent), under=over&&out.find(bone=>bone.name===parent);
    out.push({name,parent,at:over?plus(under.at,minus(at,over.at),factors(name)):at.map(v=>v*factors(name))});
  }
  return out;
};
const LIMBS=[['spine','chest'],['armL','foreL'],['foreL','handL'],['armR','foreR'],['foreR','handR'],['thighL','shinL'],['shinL','footL'],['thighR','shinR'],['shinR','footR']];
const total=body=>body.reduce((sum,{parent,at})=>sum+(parent===null?0:size(minus(at,body.find(bone=>bone.name===parent).at))),0);

test('other proportions: every limb points where the source points, the hips travel in proportion',()=>{
  for(let trial=0;trial<20;trial++){
    const lengths=Object.fromEntries(BODY.map(({name})=>[name,between(.6,1.7)])), giant=stretched(name=>lengths[name]);
    const from=axesOf(BODY), to=axesOf(giant), frames=dance([0,9,20]), source=rigOf(BODY,from), target=rigOf(giant,to), clip=clipOf(BODY,from,frames,20);
    const {clip:carried,scale}=retargetMotion(clip,{from:source,to:target});
    near([scale],[total(giant)/total(BODY)],1e-12,'the scale');
    for(const {tick,turned,moved} of frames){
      const seen=at(target,carried,tick);
      near(seen.pelvis.position,plus(giant[0].at,moved,scale),1e-9,`trial ${trial}, tick ${tick}, the hips`);
      for(const [bone,next] of LIMBS){
        const rest=minus(BODY.find(({name})=>name===next).at,BODY.find(({name})=>name===bone).at);
        near(unit(minus(seen[next].position,seen[bone].position)),unit(applied(turned[bone],rest)),1e-9,`trial ${trial}, tick ${tick}, ${bone} points`);
      }
    }
    near([retargetMotion(clip,{from:source,to:target,scale:2}).scale],[2],0,'a scale given');
  }
});

test('another rest pose: arms at rest along the body still point where the source points; told that the rests show one figure, they are off by just that',()=>{
  // The source rests with its arms out (a T), the target with its arms 50° lower (an A).
  const low=50*Math.PI/180, lowered=BODY.map(bone=>{
    const side=bone.name.endsWith('L')?1:-1, shoulder=BODY.find(({name})=>name===(side>0?'armL':'armR')).at;
    return /^(fore|hand)/.test(bone.name)?{...bone,at:plus(shoulder,applied(turning([0,0,1],-side*low),minus(bone.at,shoulder)))}:bone;
  });
  const from=axesOf(BODY), to=axesOf(lowered), frames=dance([0,12]), source=rigOf(BODY,from), target=rigOf(lowered,to), clip=clipOf(BODY,from,frames,12);
  const aligned=retargetMotion(clip,{from:source,to:target}).clip, plain=retargetMotion(clip,{from:source,to:target,align:false}).clip;
  for(const {tick,turned} of frames)for(const [bone,next] of LIMBS.filter(([bone])=>/^(arm|fore)/.test(bone))){
    const rest=minus(BODY.find(({name})=>name===next).at,BODY.find(({name})=>name===bone).at), points=seen=>unit(minus(seen[next].position,seen[bone].position));
    near(points(at(target,aligned,tick)),unit(applied(turned[bone],rest)),1e-9,`${bone} points`);
    const own=unit(applied(turned[bone],applied(turning([0,0,1],bone.endsWith('L')?-low:low),rest)));
    near(points(at(target,plain,tick)),own,1e-9,`${bone} points from its own rest`);
    ok(size(minus(own,unit(applied(turned[bone],rest))))>.8,'the two differ, or this proves nothing');
  }
});

// A leg in the plane x = 0 that steps over its foot, by the law of cosines: hip at (0, h, z), ankle where `ankle` says, knee forward.
const LEG=[['hip',null,[0,.9,0]],['thigh','hip',[0,.86,0]],['shin','thigh',[0,.46,0]],['foot','shin',[0,.06,0]]].map(([name,parent,at])=>({name,parent,at}));
const about=angle=>turning([1,0,0],angle);
const stepping=(body,tick,hip,ankle)=>{
  const at=name=>body.find(bone=>bone.name===name).at, upper=size(minus(at('shin'),at('thigh'))), lower=size(minus(at('foot'),at('shin')));
  const joint=plus(at('thigh'),hip), reach=minus(ankle,joint), far=size(reach), down=Math.atan2(reach[2],-reach[1]);
  const knee=Math.acos((upper*upper+far*far-lower*lower)/(2*upper*far)), shin=Math.acos((lower*lower+far*far-upper*upper)/(2*lower*far));
  // About +x, a limb that hangs down turns toward −z: forward is a negative angle.
  return {tick,moved:hip,turned:{hip:IDENTITY,thigh:about(-(down+knee)),shin:about(-(down-shin)),foot:about(.1*Math.sin(tick))}};
};

test('a planted foot stays planted on legs of other proportions, and a free one keeps its path in proportion',()=>{
  const from=axesOf(LEG), rest=LEG[3].at;
  // Twenty ticks on the ground while the hips go over it, then ten in the air.
  const ankle=tick=>tick<=20?rest:plus(rest,[0,.12*Math.sin(Math.PI*(tick-20)/10),.05*(tick-20)]);
  const frames=Array.from({length:31},(_,tick)=>stepping(LEG,tick,[0,-.08+.02*Math.sin(tick/3),-.2+.4*tick/30],ankle(tick)));
  const source=rigOf(LEG,from), clip=clipOf(LEG,from,frames,30);
  for(const tick of [0,11,20,27])near(at(source,clip,tick).foot.position,ankle(tick),1e-12,'the source, by trigonometry, tick '+tick);
  const other=(()=>{const out=[];for(const {name,parent,at:place} of LEG){const k={hip:1.1,thigh:1,shin:1.45,foot:.8}[name], over=out.find(bone=>bone.name===parent), was=LEG.find(bone=>bone.name===parent);out.push({name,parent,at:over?plus(over.at,minus(place,was.at),k):place.map(v=>v*k)});}return out;})();
  const to=axesOf(other), target=rigOf(other,to), options={from:source,to:target};
  const loose=retargetMotion(clip,options), held=retargetMotion(clip,{...options,marks:['foot']}), feet=carried=>Array.from({length:31},(_,tick)=>at(target,carried.clip,tick).foot);
  const slide=(places,ticks)=>Math.max(...places.slice(0,ticks+1).map(({position})=>size(minus(position,places[0].position))));
  const free=feet(loose), kept=feet(held);
  console.log(`a planted foot carried to a leg of other proportions slides by ${(100*slide(free,20)).toFixed(1)} cm without a mark, ${slide(kept,20).toExponential(1)} m with one`);
  ok(slide(free,20)>.02,'without a mark the foot slides, or this proves nothing');
  ok(slide(kept,20)<1e-9);
  kept.forEach(({position},tick)=>near(position,plus(other[3].at,minus(ankle(tick),rest),held.scale),1e-9,'the foot, tick '+tick));
  // The foot faces as it did, the hips go where they went, and no bone has changed its length.
  kept.forEach(({rotation},tick)=>near(matrixOf(rotation).flat(),product(frames[tick].turned.foot,to.foot).flat(),1e-9,'the foot faces, tick '+tick));
  for(const tick of [0,13,30]){
    const seen=at(target,held.clip,tick);
    near(seen.hip.position,plus(other[0].at,frames[tick].moved,held.scale),1e-12,'the hips');
    near([size(minus(seen.shin.position,seen.thigh.position)),size(minus(seen.foot.position,seen.shin.position))],[.4*1.45,.4*.8],1e-12,'the bones');
    ok(applied(IDENTITY,minus(seen.shin.position,seen.thigh.position))[2]>0,'the knee still bends forward');
  }
  deepEqual([held.missed,held.clip.keys.length,loose.clip.keys.length],[[],31,31]);
  // Few keys in the source: with a mark every tick has one, so that the foot does not wander between two of them.
  const sparse={...clip,keys:clip.keys.filter(({tick})=>tick%10===0)};
  deepEqual([retargetMotion(sparse,options).clip.keys.length,retargetMotion(sparse,{...options,marks:['foot']}).clip.keys.length],[4,31]);
  // Out of reach: the leg is straight, and the distance left is told, tick by tick.
  const far=retargetMotion(clip,{...options,scale:held.scale*1.9,marks:['foot']});
  ok(far.missed.length>0&&far.missed.every(({mark,by,tick})=>mark==='foot'&&by>0&&Number.isInteger(tick)));
  for(const {tick,by} of far.missed.slice(0,3)){
    const seen=at(target,far.clip,tick), wanted=plus(other[3].at,minus(ankle(tick),rest),held.scale*1.9);
    near([size(minus(seen.foot.position,wanted))],[by],1e-9,'the distance left');
    near([size(minus(seen.foot.position,seen.thigh.position))],[.4*1.45+.4*.8],2e-6,'a straight leg');
  }
});

test('a clip carried to its own rig is itself, and one carried elsewhere plays in a graph of that rig',()=>{
  const from=axesOf(BODY), frames=dance([0,8,20]), source=rigOf(BODY,from), clip={...clipOf(BODY,from,frames,20),loop:true};
  clip.keys.forEach((key,i)=>{key.morphs={smile:i/4};});
  const same=retargetMotion(clip,{from:source,to:source});
  equal(same.scale,1);equal(same.clip.loop,true);
  same.clip.keys.forEach(({pose,morphs},i)=>{
    deepEqual(morphs,clip.keys[i].morphs);
    for(const [bone,value] of Object.entries(clip.keys[i].pose)){near(matrixOf(pose[bone].rotation).flat(),matrixOf(value.rotation).flat(),1e-12,bone);if(value.position)near(pose[bone].position,value.position,1e-12,bone+' is');}
  });
  const giant=stretched(()=>1.5), to=axesOf(giant), target=rigOf(giant,to), {clip:walk,scale}=retargetMotion(clip,{from:source,to:target});
  const graph=admitPoseGraph({format:GRAPH_FORMAT,rig:target,clips:{walk},states:{walk:{clip:'walk'}},initial:'walk'});
  let state=initialGraphState(graph);while(state.tick<28)state=advanceGraph(graph,state);
  const out=poseOf(graph,state), world=resolveRigPose(target,out.pose);
  near(world.pelvis.position,plus(giant[0].at,frames[1].moved,scale),1e-9,'the hips, one cycle and eight ticks on');near([out.morphs.smile],[.25],0,'the morph');
});

test('what cannot be carried is refused by name',()=>{
  const from=axesOf(BODY), source=rigOf(BODY,from), clip=clipOf(BODY,from,dance([0,10]),10), target=rigOf(BODY,axesOf(BODY));
  const refused=(change,reason)=>{
    const options={from:source,to:target,...change};
    throws(()=>retargetMotion(options.clip??clip,(({clip:_,...rest})=>rest)(options)),error=>error instanceof RangeError&&reason.test(error.message),String(reason));
  };
  const named=map=>({map:{...Object.fromEntries(BODY.map(({name})=>[name,name])),...map}}), without=(rig,name)=>({bones:rig.bones.filter(bone=>bone.name!==name)});
  refused({to:without(target,'handL')},/map\.handL: no counterpart in the target rig/);
  refused(named({handL:'handR'}),/map\.handR: expected one distinct bone/);refused(named({tail:'handL'}),/map\.tail: not a bone of the source rig/);
  refused(named({foreL:'foreR',foreR:'foreL'}),/map\.fore[LR]: it does not hang from the counterpart of arm[LR]/);
  refused({marks:['spine']},/options\.marks\.spine: its counterpart ends no limb/);refused({marks:['tail']},/options\.marks\.tail: no counterpart/);
  refused({marks:['footL','footL']},/options\.marks: expected at most 8 distinct/);refused({align:1},/options\.align/);refused({scale:0},/options\.scale/);
  refused({clip:{...clip,length:5000},marks:['footL']},/options\.marks: the clip would need more than 4096 keys/);
  const sized=structuredClone(target);sized.bones[3].rest.scale=[2,2,2];refused({to:sized},/bone head has a scale at rest/);
  const scaled=structuredClone(clip);scaled.keys.forEach(key=>{key.pose.head.scale=[1,1,1];});refused({clip:scaled},/clip: scales are not carried between unlike rigs/);
  throws(()=>retargetMotion(clip,{from:source,to:target,speed:1}),/options\.speed: unknown field/);
});
