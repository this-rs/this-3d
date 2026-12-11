import test from 'node:test';
import {deepEqual, equal, ok, throws} from 'node:assert/strict';
import {AnimationClip, Bone, Group, NumberKeyframeTrack, QuaternionKeyframeTrack, VectorKeyframeTrack} from 'three';
import {createAssetAnimator} from '../src/asset-animation.js';

const approx = (actual, expected) => ok(Math.abs(actual - expected) < 1e-6);
const fixture = () => {
  const authoritative = new Group();
  authoritative.name = 'authority';
  authoritative.position.set(17, 0, 3);
  const visual = new Group();
  visual.name = 'visual';
  visual.position.set(4, 0, 0);
  const leg = new Bone();
  leg.name = 'leg';
  leg.position.set(9, 0, 0);
  visual.add(leg);
  authoritative.add(visual);
  const clips = [
    new AnimationClip('walk', 2, [
      new VectorKeyframeTrack('leg.position', [0, 2], [0, 0, 0, 4, 0, 0]),
      new QuaternionKeyframeTrack('leg.quaternion', [0, 2], [0, 0, 0, 1, 0, 0, 1, 0]),
    ]),
    new AnimationClip('unlisted', 1, [
      new VectorKeyframeTrack('leg.position', [0, 1], [1, 0, 0, 2, 0, 0]),
    ]),
  ];
  return {authoritative, visual, leg, clips, animator: createAssetAnimator(visual, clips, {approvedNames: ['walk']})};
};

test('replays exact sampled transforms from explicit world ticks, never frame deltas', () => {
  const {authoritative, visual, leg, animator, clips} = fixture();
  animator.play('walk', {atTick: 10, speed: 2});
  clips[0].tracks[0].values[3] = 900;   // the accepted track was copied
  deepEqual(animator.sample(9), {name:'walk', time: 0, active: false, finished: false});
  equal(leg.position.x, 9);
  equal(animator.sample(40).time, 1);
  approx(leg.position.x, 2);
  approx(leg.quaternion.z, Math.SQRT1_2);
  const expected = [...leg.position, ...leg.quaternion];
  deepEqual(animator.sample(70), {name:'walk', time:2, active:true, finished:true});
  equal(leg.position.x, 4);
  equal(animator.sample(170).time, 2);
  animator.sample(40); // rewind a previously completed clip
  deepEqual([...leg.position, ...leg.quaternion], expected);
  deepEqual(authoritative.position.toArray(), [17, 0, 3]);
  deepEqual(visual.position.toArray(), [4, 0, 0]);
  equal(animator.stop(), true);
  equal(leg.position.x, 9);
  equal(animator.sample(50), undefined);
  equal(animator.stop(), false);
});

test('looping wraps at the clip boundary; invalid requests leave playback unchanged', () => {
  const {leg, animator} = fixture();
  animator.play('walk', {atTick: 30, loop: true});
  throws(() => animator.play('unlisted', {atTick: 30}), /unapproved/i);
  throws(() => animator.play('walk', {atTick: 30, speed: Infinity}), /invalid/i);
  throws(() => animator.sample(1.5), /tick/i);
  deepEqual(animator.sample(150), {name:'walk', time:0, active:true, finished:false});
  equal(leg.position.x, 0);
  animator.sample(180);
  equal(leg.position.x, 1);
});

test('global transform, visual root and nonvisual tracks are rejected', () => {
  const {authoritative, visual, leg} = fixture();
  for (const name of ['authority.position', 'visual.position', '.position', 'leg.material.opacity']) {
    const track = new VectorKeyframeTrack(name, [0,1], [0,0,0,1,1,1]);
    const clip = new AnimationClip('walk', 1, [track]);
    throws(() => createAssetAnimator(visual, [clip], {approvedNames: ['walk']}), /visual/i);
  }
  deepEqual(authoritative.position.toArray(), [17,0,3]);
  equal(leg.position.x, 9);
});

test('an active animation does not touch any binding after a node leaves the visual tree', () => {
  const {authoritative, leg, animator} = fixture();
  animator.play('walk', {atTick: 0});
  animator.sample(30);
  authoritative.add(leg);
  leg.position.x = 7; // host-owned after reparenting
  throws(() => animator.sample(60), /visual subtree/i);
  animator.stop();
  equal(leg.position.x, 7);
});

test('morph target values sample with the same tick clock and only the visual node changes', () => {
  const {visual, leg} = fixture();
  leg.morphTargetInfluences = [.3, .7];
  const clip = new AnimationClip('face', 1, [new NumberKeyframeTrack('leg.morphTargetInfluences', [0,1], [0,1,1,0])]);
  const a = createAssetAnimator(visual, [clip], {approvedNames:['face'],ticksPerSecond:100});
  a.play('face', {atTick: 0});
  a.sample(50);
  deepEqual(leg.morphTargetInfluences, [.5,.5]);
  a.stop();
  deepEqual(leg.morphTargetInfluences, [.3,.7]);
});

test('samples an embedded GLB cubic clip emitted by Three GLTFLoader', async () => {
  const {GLTFLoader} = await import('three/addons/loaders/GLTFLoader.js');
  const bytes = new Float32Array(20);
  bytes.set([0,1]); // two time keys
  bytes[14] = 2;  // X of the second key, with zero incoming/outgoing tangents
  const gltf = {
    asset:{version:'2.0'},scene:0,scenes:[{nodes:[0]}],nodes:[{name:'hinge'}],
    buffers:[{byteLength:bytes.byteLength}],
    bufferViews:[{buffer:0,byteOffset:0,byteLength:8},{buffer:0,byteOffset:8,byteLength:72}],
    accessors:[
      {bufferView:0,componentType:5126,count:2,type:'SCALAR',min:[0],max:[1]},
      {bufferView:1,componentType:5126,count:6,type:'VEC3'},
    ],
    animations:[{name:'bend',samplers:[{input:0,output:1,interpolation:'CUBICSPLINE'}],
      channels:[{sampler:0,target:{node:0,path:'translation'}}]}],
  };
  const raw = Buffer.from(JSON.stringify(gltf));
  const json = Buffer.alloc(Math.ceil(raw.length/4)*4, 0x20);
  raw.copy(json);
  const buffer = Buffer.alloc(28+json.length+bytes.byteLength);
  buffer.writeUInt32LE(0x46546c67,0);
  buffer.writeUInt32LE(2,4);
  buffer.writeUInt32LE(buffer.length,8);
  buffer.writeUInt32LE(json.length,12);
  buffer.writeUInt32LE(0x4e4f534a,16);
  json.copy(buffer,20);
  buffer.writeUInt32LE(bytes.byteLength,20+json.length);
  buffer.writeUInt32LE(0x004e4942,24+json.length);
  Buffer.from(bytes.buffer).copy(buffer,28+json.length);
  const data = buffer.buffer.slice(buffer.byteOffset,buffer.byteOffset+buffer.byteLength);
  const asset = await new GLTFLoader().parseAsync(data,'');
  const a = createAssetAnimator(asset.scene,asset.animations,{approvedNames:['bend']});
  a.play('bend',{atTick:30});
  a.sample(45);
  approx(asset.scene.getObjectByName('hinge').position.x,.3125);
  a.sample(90);
  equal(asset.scene.getObjectByName('hinge').position.x,2);
});

test('crossfade has exact reversible endpoints and shortest-arc rotation with disjoint channel rest values',()=>{
  const {authoritative,visual,leg}=fixture();
  const turn=(degrees)=>[0,0,Math.sin(degrees*Math.PI/360),Math.cos(degrees*Math.PI/360)];
  leg.morphTargetInfluences=[.2];
  const clips=[
    new AnimationClip('from',2,[
      new QuaternionKeyframeTrack('leg.quaternion',[0,2],[...turn(170),...turn(170)]),
      new VectorKeyframeTrack('leg.position',[0,2],[0,0,0,4,0,0]),
    ]),
    new AnimationClip('to',2,[
      new QuaternionKeyframeTrack('leg.quaternion',[0,2],[...turn(-170),...turn(-170)]),
      new NumberKeyframeTrack('leg.morphTargetInfluences',[0,2],[.6,1]),
      new VectorKeyframeTrack('leg.scale',[0,2],[2,2,2,2,2,2]),
    ]),
  ];
  const a=createAssetAnimator(visual,clips,{approvedNames:['from','to'],ticksPerSecond:60});
  a.play('from',{atTick:30});
  a.sample(60);
  const old=leg.position.x;
  a.crossfade('to',{atTick:60,fadeTicks:60});
  equal(leg.position.x,old); // planning has no writes
  equal(a.sample(59).name,'from');approx(leg.position.x,29/30);
  deepEqual(a.sample(60).transition,{from:'from',progress:0});
  equal(leg.position.x,old);
  deepEqual(a.sample(90).transition,{from:'from',progress:.5});
  approx(leg.position.x,5.5); // outgoing x=2 toward rest x=9
  approx(Math.abs(leg.quaternion.z),1);approx(leg.quaternion.w,0);
  approx(leg.morphTargetInfluences[0],.45);
  approx(leg.scale.x,1.5);
  const midpoint=[...leg.position,...leg.quaternion,...leg.scale,...leg.morphTargetInfluences];
  equal(a.sample(120).transition,undefined);
  equal(leg.position.x,9);approx(leg.scale.x,2);approx(leg.morphTargetInfluences[0],.8);
  a.sample(90);
  deepEqual([...leg.position,...leg.quaternion,...leg.scale,...leg.morphTargetInfluences],midpoint);
  deepEqual(authoritative.position.toArray(),[17,0,3]);
  a.stop();
  equal(leg.position.x,9);deepEqual(leg.quaternion.toArray(),[0,0,0,1]);
  equal(leg.scale.x,1);deepEqual(leg.morphTargetInfluences,[.2]);
});

test('same-clip restart uses distinct timelines and a sampled settled pair can be replaced',()=>{
  const {leg,animator}=fixture();
  animator.play('walk',{atTick:0});
  animator.crossfade('walk',{atTick:60,fadeTicks:60});
  animator.sample(90); // lerp outgoing x=3 and restarted x=1
  approx(leg.position.x,2);
  throws(()=>animator.crossfade('walk',{atTick:130,fadeTicks:4}),/overlaps/);
  throws(()=>animator.crossfade('walk',{atTick:Number.MAX_SAFE_INTEGER,fadeTicks:1}),/Invalid animation fade length/);
  equal(leg.position.x,2);
  animator.sample(120);
  animator.crossfade('walk',{atTick:120,fadeTicks:30});
  animator.sample(135);
  approx(leg.position.x,1.5);
  animator.play('walk',{atTick:150});
  equal(leg.position.x,9);
  equal(animator.sample(149).active,false);
});

test('an invalidated outgoing-only binding rejects the entire fade sample before any write',()=>{
  const {authoritative,visual,leg}=fixture();
  const arm=new Bone();arm.name='arm';visual.add(arm);
  const clips=[new AnimationClip('from',1,[
    new VectorKeyframeTrack('leg.position',[0,1],[0,0,0,4,0,0]),
    new VectorKeyframeTrack('arm.position',[0,1],[1,0,0,4,0,0]),
  ]),new AnimationClip('to',1,[new VectorKeyframeTrack('leg.position',[0,1],[10,0,0,12,0,0])])];
  const a=createAssetAnimator(visual,clips,{approvedNames:['from','to']});
  throws(()=>a.crossfade('to',{atTick:0,fadeTicks:1}),/requires a playing clip/);
  a.play('from',{atTick:0});a.sample(15);a.crossfade('to',{atTick:15,fadeTicks:30});
  authoritative.add(arm);
  arm.position.x=87;
  throws(()=>a.sample(30),/visual subtree/);
  equal(leg.position.x,1);equal(arm.position.x,87);
  a.stop();
  equal(leg.position.x,9);equal(arm.position.x,87);
});
