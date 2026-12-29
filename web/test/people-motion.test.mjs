import {test} from 'node:test';
import {deepEqual,equal,ok} from 'node:assert/strict';
import {AnimationClip,Group,NumberKeyframeTrack,PerspectiveCamera,QuaternionKeyframeTrack} from 'three';
import {createGaze} from '../presentation/people-gaze.js';
import {createHairMotion} from '../presentation/people-hair-motion.js';

test('a held expression borrows the rest blink without accumulating on a paused pose',()=>{
  const head=new Group(),face=new Group(),camera=new PerspectiveCamera();
  head.name='Head';
  const eyes=['eye_left','eye_right'].map((name,i)=>{
    const eye=new Group();
    eye.name=name;
    eye.position.x=i?-.03:.03;
    head.add(eye);
    return eye;
  });
  head.add(face);
  face.morphTargetDictionary={'eye-blink':1};
  face.morphTargetInfluences=[.75,.12];
  const rest=new AnimationClip('rest',2,[
    new NumberKeyframeTrack('face.morphTargetInfluences',[0,1,2],[0,0,0,1,0,0]),
    new QuaternionKeyframeTrack('eye_left.quaternion',[0,1],[0,0,0,1,0,.1,0,Math.sqrt(.99)]),
  ]);
  const gaze=createGaze(head,rest);
  camera.position.set(.13,0,1);
  function pose(time,walking=false){
    gaze.restore();
    gaze.update(camera,time,1,walking);
    return eyes.map(eye=>[eye.position.z,...eye.quaternion.toArray()]);
  }
  const open=pose(0);
  ok(eyes[0].rotation.y>0&&eyes[0].rotation.y<eyes[1].rotation.y);
  const closed=pose(1);
  deepEqual(face.morphTargetInfluences,[.75,1]);
  ok(eyes[0].position.z<0);
  deepEqual(pose(1),closed);
  deepEqual(pose(2),open);
  const run=pose(.3,true);
  camera.position.x=-.13;
  deepEqual(pose(.3,true),run);
  gaze.restore();
  deepEqual(face.morphTargetInfluences,[.75,.12]);
});

test('hair trails a sprint, overshoots at braking and settles across different frame rates',()=>{
  for(const fps of [15,30,60,120]){
    const head=new Group(),hair=createHairMotion();
    for(let i=0;i<=fps*2;i++){
      const time=i/fps;
      head.position.z=Math.min(1,time)*5;
      head.updateMatrixWorld();
      hair.update(head,time);
      ok(hair.swing.length()<=.072001);
      if(i===fps){
        ok(hair.swing.z<-.04&&hair.bend.z>-.02&&hair.bend.z<-.01);
        const snapshot=hair.swing.clone();
        hair.update(head,time);
        deepEqual(hair.swing,snapshot);
      }
      if(i===fps*1.2)ok(hair.swing.z>.01);
    }
    ok(hair.swing.length()<.006);
    head.position.x=300;
    head.updateMatrixWorld();
    hair.update(head,2.01);
    equal(hair.swing.length(),0);
    hair.update(head,1);
    equal(hair.bend.length(),0);
  }
});

test('brief binocular changes of fixation stay repeatable and do not steer a running gaze',()=>{
  const head=new Group(),camera=new PerspectiveCamera();
  head.name='Head';
  const eyes=['eye_left','eye_right'].map((name,i)=>{
    const eye=new Group();
    eye.name=name;
    eye.position.x=i?-.03:.03;
    head.add(eye);
    return eye;
  });
  const gaze=createGaze(head,new AnimationClip('rest',4,[]));
  camera.position.set(0,0,1);
  function pose(time,walking=false){
    gaze.restore();
    gaze.update(camera,time,0,walking);
    return eyes.map(eye=>eye.rotation.y);
  }
  const first=pose(.7),second=pose(1.7);
  for(let i=0;i<2;i++)ok(second[i]-first[i]>.01&&second[i]-first[i]<.04);
  ok(first[0]<first[1]&&second[0]<second[1]);
  deepEqual(pose(.7),first);
  deepEqual(pose(.7,true),pose(1.7,true));
});
