import test from 'node:test';
import {deepEqual, equal, ok, throws} from 'node:assert/strict';
import {AnimationClip, Bone, Group, Mesh, NumberKeyframeTrack, Quaternion, QuaternionKeyframeTrack, Vector3, VectorKeyframeTrack} from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {advanceGraph, decodeGraphState, encodeGraphState, initialGraphState, poseOf, resolveRigPose, samplePoseClip} from '@this-rs/3d/pose-graph';
import {bindPose, createGraphAnimator, poseClipFromAnimation, rigFromObject} from '@this-rs/3d/pose-three';
import {createAssetAnimator} from '@this-rs/3d/asset-animation';
import {dice, near} from './fixtures/turns.mjs';
import {leafAsset} from './fixtures/rig-glb.mjs';

const {between,direction}=dice(7);
const turn=(limit=2)=>new Quaternion().setFromAxisAngle(new Vector3(...direction()),between(-limit,limit)).toArray();
const face=(name,targets,weights)=>{const mesh=new Mesh();mesh.name=name;mesh.morphTargetDictionary=Object.fromEntries(targets.map((target,i)=>[target,i]));mesh.morphTargetInfluences=[...weights];return mesh;};
/** Hips, an arm behind a node without a name, a hand, and two faces that both have a `smile`. */
const figure=()=>{
  const root=new Group(), hips=new Bone(), between_=new Group(), arm=new Bone(), hand=new Bone(), head=face('head',['blink','smile'],[.1,.3]), brows=face('brows',['smile'],[.2]);
  root.name='visual';hips.name='hips';arm.name='arm';hand.name='hand';
  hips.position.set(0,1,0);between_.position.set(.1,.4,0);between_.quaternion.set(.6,0,0,.8);between_.scale.setScalar(1.5);arm.position.set(.2,0,.1);arm.quaternion.set(0,.6,0,.8);hand.position.set(.5,0,0);
  root.add(hips,head,brows);hips.add(between_);between_.add(arm);arm.add(hand);
  return {root,hips,arm,hand,head,brows};
};
const values=({hips,arm,hand,head,brows})=>[hips,arm,hand].flatMap(node=>[...node.position,...node.quaternion,...node.scale]).concat(head.morphTargetInfluences,brows.morphTargetInfluences);
// Walk and run pose different things: walk the hand and one face, run the size of the arm and the other face.
const seconds=(from,to,size)=>[from,(from+to)/2,to].flatMap(()=>size());
const walk=new AnimationClip('walk',2,[
  new VectorKeyframeTrack('hips.position',[0,1,2],seconds(0,2,()=>[between(-1,1),between(0,2),between(-1,1)])),
  new QuaternionKeyframeTrack('arm.quaternion',[0,1,2],seconds(0,2,()=>turn(.8))),
  new QuaternionKeyframeTrack('hand.quaternion',[0,1,2],seconds(0,2,()=>turn(.8))),
  new NumberKeyframeTrack('head.morphTargetInfluences',[0,1,2],[0,1, .5,.25, 1,0])]);
const sprint=new AnimationClip('run',1,[
  new VectorKeyframeTrack('hips.position',[0,.5,1],seconds(0,1,()=>[between(-1,1),between(0,2),between(-1,1)])),
  new QuaternionKeyframeTrack('arm.quaternion',[0,.5,1],seconds(0,1,()=>turn(.8))),
  new VectorKeyframeTrack('arm.scale',[0,.5,1],[1,1,1, 1.5,1.25,2, 1,1,1]),
  new NumberKeyframeTrack('brows.morphTargetInfluences',[0,.5,1],[0,1,0])]);
const until=(graph,tick,parameters=()=>({}),events=()=>[])=>{const states=[initialGraphState(graph)];while(states.at(-1).tick<tick)states.push(advanceGraph(graph,states.at(-1),parameters(states.length),events(states.length)));return states;};

test('a graph fades between two animations of an asset as the asset animator does, sizes and faces included, on every tick',()=>{
  const theirs=figure(), mine=figure(), names=['walk','run'];
  const own=createAssetAnimator(theirs.root,[walk,sprint],{approvedNames:names});
  own.play('walk',{atTick:0,loop:true});own.sample(0);own.crossfade('run',{atTick:70,fadeTicks:40,loop:true});
  const animator=createAssetAnimator(mine.root,[walk,sprint],{approvedNames:names,graph:{clips:{walk:{loop:true},run:{loop:true}},
    states:{walk:{clip:'walk'},run:{clip:'run'}},initial:'walk',transitions:[{from:'walk',to:'run',ticks:40,afterTicks:70}]}});
  const states=until(animator.graph,200);
  let worst=0, moved=0;
  for(const [tick,state] of states.entries()){
    own.sample(tick);const out=animator.sample(state);
    if(tick>70&&tick<110)equal(out.transition.progress,(tick-70)/40);
    const a=values(theirs), b=values(mine);
    a.forEach((v,i)=>{worst=Math.max(worst,Math.abs(v-b[i]));});moved+=Math.abs(b[0]);
  }
  console.log('graph and asset animator, one crossfade: largest difference '+worst.toExponential(1));
  ok(worst<1e-12&&moved>10);
  // What each leaves alone it holds as the asset stood, and `stop` puts everything back.
  equal(mine.root.name,'visual');
  equal(animator.stop(),true);deepEqual(values(mine),values(figure()));equal(animator.stop(),false);
});

test('what the asset animator refuses the graph plays: a fade interrupted by an event, kept as text and taken up on another copy of the asset',()=>{
  const make=()=>{const asset=figure();return {asset,...createAssetAnimator(asset.root,[walk,sprint],{approvedNames:['walk','run'],graph:{clips:{walk:{loop:true}},events:['go','stop'],
    parameters:{pace:{default:0,min:0,max:1}},states:{move:{blend:{parameter:'pace',samples:[{at:0,clip:'walk'},{at:1,clip:'run'}]}},stand:{clip:'walk'}},initial:'stand',
    transitions:[{from:'stand',to:'move',ticks:30,when:[{event:'go'}]},{from:'*',to:'stand',ticks:20,when:[{event:'stop'}],restart:true}]}})};};
  const theirs=figure(), own=createAssetAnimator(theirs.root,[walk,sprint],{approvedNames:['walk','run']});
  own.play('walk',{atTick:0});own.sample(0);own.crossfade('run',{atTick:10,fadeTicks:30});own.sample(15);
  throws(()=>own.crossfade('walk',{atTick:20,fadeTicks:20}),/overlaps a retained transition/);
  const first=make(), pace=()=>({pace:.6}), told=tick=>tick===10?['go']:tick===20||tick===26?['stop']:[], states=until(first.graph,70,pace,told);
  deepEqual([states[9].state,states[10].state,states[20].state,states[20].fade.from.fade.from.state,states[26].fade.from.since],['stand','move','stand','stand',20]);
  // No jump: a tick never moves the hips by more than the clips and the fades do together.
  let before;
  for(const state of states){first.sample(state,pace(state.tick));const now=first.asset.hips.position.clone();if(before)ok(now.distanceTo(before)<.25,'a jump at tick '+state.tick);before=now;}
  const second=make(), text=encodeGraphState(first.graph,states[24]);
  let state=decodeGraphState(second.graph,text);
  while(state.tick<70)state=advanceGraph(second.graph,state,pace(state.tick+1),told(state.tick+1));
  second.sample(state,pace(70));deepEqual(values(second.asset),values(first.asset));
  // A bone taken out of the asset: nothing is written any more, and stopping leaves it alone.
  const {asset}=second, held=values(asset), other=new Group();
  other.add(asset.hand);throws(()=>second.sample(states[40],pace(40)),/hand no longer belongs to the visual subtree/);deepEqual(values(asset),held);
  asset.hand.position.set(7,7,7);const turned=asset.hand.quaternion.toArray();second.stop();
  deepEqual([asset.hand.position.toArray(),asset.hand.quaternion.toArray()],[[7,7,7],turned]);equal(asset.hips.position.y,1);
});

test('a morph target is carried under its name, and under that of its mesh where two meshes weigh one name differently',()=>{
  const {root,head,brows}=figure(), all=new NumberKeyframeTrack('head.morphTargetInfluences',[0,1],[0,1, .5,.25]), smile=new NumberKeyframeTrack('brows.morphTargetInfluences',[0,1],[1,.25]);
  const both=poseClipFromAnimation(new AnimationClip('both',1,[all,smile]),{root}).clip;
  deepEqual([both.keys[0],both.keys[30],both.keys[60]].map(key=>key.morphs),[{blink:0,smile:1},{blink:.25,smile:.625},{blink:.5,smile:.25}]);
  const apart=new AnimationClip('apart',1,[all,new NumberKeyframeTrack('brows.morphTargetInfluences',[0,1],[1,.75])]);
  throws(()=>poseClipFromAnimation(apart,{root}),/head and brows weigh smile differently at tick 1: tell them apart with perMesh/);
  const named=poseClipFromAnimation(apart,{root,perMesh:true}).clip;
  deepEqual(named.keys[60].morphs,{'head.blink':.5,'head.smile':.25,'brows.smile':.75});
  const bound=bindPose(root,['hips']);
  bound.apply({},named.keys[60].morphs);deepEqual([head.morphTargetInfluences,brows.morphTargetInfluences],[[.5,.25],[.75]]);
  bound.apply({},both.keys[0].morphs);deepEqual([head.morphTargetInfluences,brows.morphTargetInfluences],[[0,1],[1]]);
  // One target alone, by name or by place, as an editor writes it.
  for(const target of ['smile','1'])deepEqual(poseClipFromAnimation(new AnimationClip('one',1,[new NumberKeyframeTrack(`head.morphTargetInfluences[${target}]`,[0,1],[0,1])]),{root}).clip.keys[60].morphs,{smile:1});
  const refused=(track,reason,options={root})=>throws(()=>poseClipFromAnimation(new AnimationClip('no',1,[track]),options),reason);
  refused(new NumberKeyframeTrack('head.morphTargetInfluences',[0,1],[0,0,1.5,0]),/the weight of blink on head leaves 0\.\.1 at tick 41/);
  refused(new NumberKeyframeTrack('head.morphTargetInfluences[frown]',[0,1],[0,1]),/head has no name for a morph target/);
  refused(new NumberKeyframeTrack('chin.morphTargetInfluences',[0,1],[0,1]),/missing bone chin/);refused(new NumberKeyframeTrack('head.morphTargetInfluences',[0,1],[0,1]),/unexpected value size/);
  refused(all,/perMesh names the meshes below a root/,{perMesh:true});
});

test('the rig read from an asset puts every joint where Three does, through nodes that have no name',()=>{
  const asset=figure(), rig=rigFromObject(asset.root,['hand']);
  deepEqual(rig.bones.map(({name,parent})=>[name,parent]),[['hips',undefined],['node:1','hips'],['arm','node:1'],['hand','arm']]);
  asset.root.position.set(5,6,7);asset.root.quaternion.set(0,.6,0,.8);asset.root.updateMatrixWorld(true);
  const world=resolveRigPose(rig,{arm:{rotation:[0,0,.6,.8]}});asset.arm.quaternion.set(0,0,.6,.8);asset.root.updateMatrixWorld(true);
  for(const name of ['hips','arm','hand']){
    near(world[name].position,asset.root.worldToLocal(asset[name].getWorldPosition(new Vector3())).toArray(),1e-12,name+' is');
    const facing=asset.root.getWorldQuaternion(new Quaternion()).invert().multiply(asset[name].getWorldQuaternion(new Quaternion()));
    near([Math.abs(facing.dot(new Quaternion(...world[name].rotation)))],[1],1e-12,name+' faces');near(world[name].scale,asset[name].getWorldScale(new Vector3()).toArray(),1e-12,name+' has the size');
  }
  throws(()=>rigFromObject(asset.root,['tail']),/missing bone tail/);
});

test('a loop that lasts no whole number of ticks says so, and plays in the number it is given',()=>{
  // Twenty-five frames at 24 a second are 62.5 ticks at 60 a second.
  const clip=new AnimationClip('loop',25/24,[new VectorKeyframeTrack('hips.position',[0,25/24],[0,0,0, 5,0,0])]);
  throws(()=>poseClipFromAnimation(clip,{loop:true}),/this one lasts 62\.5; give ticks, for example 63/);
  const played=poseClipFromAnimation(clip,{loop:true,ticks:62}).clip, rig={bones:[{name:'hips'}]};
  equal(played.length,62);for(const tick of [0,1,31,61])near(samplePoseClip(rig,played,tick).pose.hips.position,[5*tick/62,0,0],1e-6,'tick '+tick);
  for(const ticks of [0,1.5,5000])throws(()=>poseClipFromAnimation(clip,{ticks}),/ticks must be a whole number|more than 4096 keys/);
});

test('a loaded GLB plays through a graph, joint and face',async()=>{
  const {bytes}=leafAsset(.5,true), load=async()=>new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength),'');
  const [theirs,mine]=[await load(),await load()], own=createAssetAnimator(theirs.scene,theirs.animations,{approvedNames:['flex']}), graph={clips:{flex:{loop:true}},states:{flex:{clip:'flex'}},initial:'flex'};
  own.play('flex',{atTick:0,loop:true});
  const animator=createAssetAnimator(mine.scene,mine.animations,{approvedNames:['flex'],graph}), read=({scene})=>[...scene.getObjectByName('Tip').position,...scene.getObjectByName('Sheet').morphTargetInfluences];
  for(const state of until(animator.graph,90)){own.sample(state.tick);animator.sample(state);near(read(mine),read(theirs),1e-12,'tick '+state.tick);}
  equal(read(mine)[3],.5);
  const refused=(change,reason)=>throws(()=>createAssetAnimator(mine.scene,mine.animations,{approvedNames:['flex'],graph:{...graph,...change}}),reason);
  refused({clips:{flex:{},jump:{}}},/Unapproved animation clip: jump/);refused({states:{flex:{clip:'jump'}}},/graph\.states\.flex\.clip: unknown clip/);
  refused({clips:{flex:{speed:2}}},/unknown option speed/);refused({rig:{bones:[]}},/unknown option rig/);refused({initial:'jump'},/graph\.initial/);
  throws(()=>createGraphAnimator(mine.scene,mine.animations,{...graph,clips:{jump:{}}}),/no animation is named jump/);
  throws(()=>createGraphAnimator(mine.scene,[...mine.animations,...mine.animations],graph),/two animations are named flex/);
  throws(()=>createGraphAnimator(mine.scene,mine.animations,{...graph,clips:{}}),/expected animations, and the clips to use by name/);
});
