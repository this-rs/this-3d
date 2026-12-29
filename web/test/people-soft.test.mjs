import {test} from 'node:test';
import {equal,ok} from 'node:assert/strict';
import {Bone,Group,Vector3} from 'three';
import {createSoftTissue} from '../presentation/people-soft.js';

function rig(){
  const root=new Group();
  for(const name of ['Head','Spine2','LeftArm','LeftForeArm','RightArm','RightForeArm']){
    const bone=new Bone();
    bone.name=name;
    root.add(bone);
  }
  const {uniforms,update}=createSoftTissue(root);
  function pose(seconds,age=1){
    root.updateMatrixWorld(true);
    update(seconds,age);
  }
  return {root,pose,u:uniforms,head:uniforms.softHead.value};
}

test('gravity follows world down through skinning and age increases compliance',()=>{
  const {root,pose,head,u}=rig();
  root.rotation.z=Math.PI/2;
  pose(0,-1);
  const young=head.length();
  ok(young>0&&young<.0005);
  pose(0,2);
  equal(u.softAge.value,1);
  ok(head.length()>young&&head.length()<.004);
  ok(head.clone().applyQuaternion(root.quaternion).distanceTo(new Vector3(0,-.0038,0))<1e-10);
});

test('local arm swing has a bounded response and returns to equilibrium without oscillation',()=>{
  const {root,pose,u}=rig();
  pose(0);
  const arm=u.softLeftArm.value,rest=arm.clone();
  root.getObjectByName('LeftArm').rotation.z=.22;
  pose(1/60);
  const world=()=>arm.clone().applyQuaternion(root.getObjectByName('LeftArm').quaternion);
  ok(world().x<0);
  ok(u.softRightArm.value.equals(rest));
  const once=arm.clone();
  pose(1/60);
  ok(arm.equals(once));
  let peak=0;
  for(let i=2;i<=90;i++){
    pose(i/60);
    const lag=world().distanceTo(rest);
    peak=Math.max(peak,lag);
    if(i>30)ok(lag<.00002);
  }
  ok(peak>.0001&&peak<.003);
  ok(world().distanceTo(rest)<1e-10);
});

test('constant speed produces no drag and seeks do not store impulses',()=>{
  for(const hz of [24,60,120]){
    const {root,pose,head}=rig();
    pose(0);
    const rest=head.clone();
    for(let i=1;i<=hz;i++){
      root.position.x=i/hz;
      pose(i/hz);
      ok(head.x<=1e-12&&head.x>-.003);
    }
    ok(head.distanceTo(rest)<1e-9);
    root.position.x=100;
    pose(1+1/hz);
    ok(head.equals(rest));
    pose(0);
    ok(head.equals(rest));
  }
});
