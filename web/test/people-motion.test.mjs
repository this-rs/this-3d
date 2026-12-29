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

test('resting eyes settle together, look down, and vary their timing beyond the source loop',()=>{
  const head=new Group(),camera=new PerspectiveCamera();
  head.name='Head';
  const eyes=['eye_left','eye_right'].map((name,i)=>{
    const eye=new Group();
    eye.name=name;
    eye.position.x=i?-.031:.031;
    head.add(eye);
    return eye;
  });
  head.morphTargetDictionary={'eye-blink':0};
  head.morphTargetInfluences=[0];
  const gaze=createGaze(head,new AnimationClip('rest',12,[]));
  camera.position.z=.75;
  function pose(seconds){
    gaze.restore();
    gaze.update(camera,seconds,0,false);
    return {yaw:eyes.map(e=>e.rotation.y),pitch:eyes[0].rotation.x,lid:gaze.lid.value};
  }
  const first=pose(.7);
  deepEqual(pose(.9),first);
  const ahead=pose(1.7),down=pose(4.5);
  ok(down.pitch>ahead.pitch+.04&&down.lid>ahead.lid+.03);
  let previous=pose(0),moving=0,different=0,blinks=0;
  for(let i=1;i<=120*12;i++){
    const current=pose(i/120);
    const left=current.yaw[0]-previous.yaw[0],right=current.yaw[1]-previous.yaw[1];
    ok(current.yaw[0]<current.yaw[1]);
    ok(Math.abs(left-right)<.001&&Math.abs(left)<.04);
    if(Math.abs(left)>.0001)moving++;
    if(current.lid>.5&&previous.lid<=.5)blinks++;
    if(Math.abs(pose(12+i/120).yaw[0]-current.yaw[0])>.01)different++;
    previous=current;
  }
  ok(moving>30&&moving<180);
  ok(different>360&&blinks>=1);
  deepEqual(pose(.7),first);
});

test('a change in quaternion sign leaves the lid still and each eye keeps its own authored angle',()=>{
  const head=new Group(),camera=new PerspectiveCamera();
  head.name='Head';
  head.morphTargetDictionary={'eye-blink':0};
  head.morphTargetInfluences=[0];
  const tracks=['eye_left','eye_right'].map((name,i)=>{
    const eye=new Group();
    eye.name=name;
    head.add(eye);
    const q=[.06,i?-.03:.03,0,Math.sqrt(1-.06**2-.03**2)];
    return new QuaternionKeyframeTrack(name+'.quaternion',[0,1],[...q,...q.map(v=>-v)]);
  });
  const gaze=createGaze(head,new AnimationClip('rest',2,tracks));
  camera.position.z=1;
  gaze.update(camera,0,1,true);
  const lid=gaze.lid.value;
  ok(lid>.2);
  ok(head.children[0].rotation.y>0&&head.children[1].rotation.y<0);
  gaze.restore();
  gaze.update(camera,1,1,true);
  equal(gaze.lid.value,lid);
});

test('eyes lead a bounded neck and head turn, preserving the opening pose and the walker',()=>{
  const neck=new Group(),head=new Group(),eye=new Group(),camera=new PerspectiveCamera();
  neck.name='Neck';
  head.name='Head';
  head.position.set(0,.055,.022);
  eye.name='eye_left';
  eye.position.set(.031,.049,.092);
  head.add(eye);
  neck.add(head);
  camera.position.set(0,.1,.84);
  neck.rotation.x=.02;
  head.rotation.z=-.03;
  const gaze=createGaze(neck,new AnimationClip('rest',12,[]));
  const angles=()=>[neck.quaternion.clone(),head.quaternion.clone()];
  const raw=angles();
  function pose(seconds,walking=false){
    gaze.restore();
    gaze.update(camera,seconds,0,walking);
    return angles();
  }
  deepEqual(pose(.73),raw);
  const before=pose(7.12),yaw=eye.rotation.y;
  deepEqual(pose(7.22),before);
  ok(Math.abs(eye.rotation.y-yaw)>.09);
  const turn=pose(7.82);
  const neckAngle=turn[0].angleTo(raw[0]),headAngle=turn[1].angleTo(raw[1]);
  ok(neckAngle>.01&&headAngle>neckAngle);
  ok(neckAngle+headAngle>.035&&neckAngle+headAngle<.09);
  deepEqual(pose(7.82),turn);
  deepEqual(pose(.73),raw);
  deepEqual(pose(7.82),turn);
  gaze.restore();
  neck.rotation.y=-.21;
  head.rotation.x=.16;
  const walk=angles();
  gaze.update(camera,7.82,0,true);
  deepEqual(angles(),walk);
  deepEqual(pose(7.84,true),walk);
});

test('gait changes blend the head and eyes together, while pauses and seeks stay deterministic',()=>{
  const neck=new Group(),head=new Group(),eye=new Group(),camera=new PerspectiveCamera();
  neck.name='Neck';
  head.name='Head';
  eye.name='eye_left';
  neck.add(head);
  head.add(eye);
  camera.position.set(-.12,0,.8);
  const gaze=createGaze(neck,new AnimationClip('rest',12,[]));
  function pose(seconds,walking){
    gaze.restore();
    gaze.update(camera,seconds,0,walking);
    return [neck.rotation.y,head.rotation.y,eye.rotation.y];
  }
  const rest=pose(7.76,false);
  const first=pose(7.77,true),middle=pose(7.855,true);
  deepEqual(pose(7.855,true),middle);
  const moving=pose(7.96,true);
  const stopped=pose(7.97,false),returning=pose(8.08,false);
  for(let i=0;i<3;i++){
    ok(Math.abs(rest[i])>.01);
    ok(Math.abs(first[i]-rest[i])<.003);
    ok(Math.abs(middle[i]/rest[i]-.5)<.2);
    ok(Math.abs(moving[i])<1e-8);
    ok(Math.abs(stopped[i])<.003);
    ok(Math.abs(returning[i])>.005);
  }
  deepEqual(pose(7.76,false),rest);
  pose(7.77,true);
  deepEqual(pose(7.855,true),middle);
  deepEqual(pose(17,true),moving);
  deepEqual(pose(7.76,false),rest);
});

test('the cap under each lid follows the rotated eye in bind space through a blink and a root move',()=>{
  const root=new Group(),head=new Group(),camera=new PerspectiveCamera();
  head.name='Head';
  head.position.set(0,1.59,0);
  root.add(head);
  const eyes=['eye_left','eye_right'].map((name,i)=>{
    const eye=new Group();
    eye.name=name;
    eye.position.set(i?-.031:.031,.052,.086);
    head.add(eye);
    return eye;
  });
  head.morphTargetDictionary={'eye-blink':0};
  head.morphTargetInfluences=[.34];
  const gaze=createGaze(root,new AnimationClip('rest',2,[]));
  camera.position.set(.13,1.71,.7);
  for(const time of [0,.24,.8,1.23,.24]){
    gaze.restore();
    root.position.x+=.025;
    root.rotation.y+=.04;
    gaze.update(camera,time,0,false);
    for(const [i,name] of ['corneaLeft','corneaRight'].entries()){
      const eye=eyes[i];
      const expected=eye.position.clone().set(0,0,.00535)
        .applyQuaternion(eye.quaternion).add(eye.position).add(head.position);
      ok(gaze.uniforms[name].value.distanceTo(expected)<1e-8);
    }
  }
});

test('Peripheral portrait contact leaves a three-quarter pose, without steering the walking gaze',()=>{
  const head=new Group(),camera=new PerspectiveCamera();
  head.name='Head';
  const eyes=['eye_left','eye_right'].map((name,i)=>{
    const eye=new Group();
    eye.name=name;
    eye.position.x=i?-.031:.031;
    head.add(eye);
    return eye;
  });
  const gaze=createGaze(head,new AnimationClip('rest',4,[]));
  function angles(a,moving=false){
    camera.position.set(Math.sin(a),0,Math.cos(a));
    gaze.restore();
    gaze.update(camera,0,0,moving);
    return eyes.map(eye=>eye.rotation.y);
  }
  const oblique=angles(.61);
  ok(oblique[0]>.06&&oblique[1]<.3&&oblique[1]>oblique[0]);
  deepEqual(angles(.61,true),angles(-.61,true));
  deepEqual(angles(1.2),angles(-1.2));
});
