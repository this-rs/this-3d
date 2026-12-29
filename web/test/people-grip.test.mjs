import {test} from 'node:test';
import {ok,deepEqual} from 'node:assert/strict';
import {Bone,Group,Quaternion,Vector3} from 'three';
import {bindGrip} from '../presentation/people-grip.js';

function rig(){
  const root=new Group();
  function add(parent,name,x,y,z){
    const bone=new Bone();
    parent.add(bone);
    bone.name=name;
    bone.position.set(x,y,z);
    return bone;
  }
  for(const [side,s] of [['Left',1],['Right',-1]]){
    const elbow=add(root,side+'ForeArm',0,-.30,0);
    const hand=add(elbow,side+'Hand',0,-.26,0);
    for(const [i,digit] of ['Thumb','Index','Middle','Ring','Pinky'].entries()){
      const name=hand.name+digit;
      const base=add(hand,name+1,-s*.005*(3-i),i===0?-.02:-.075,.018*(3-i));
      const middle=add(base,name+2,-s*.012,-.034,0);
      add(middle,name+3,-s*.015,-.020,0);
    }
  }
  return {get:name=>root.getObjectByName(name),grip:bindGrip(root)};
}

const angle=bone=>bone.quaternion.angleTo(new Quaternion());
const run={motion:1,run:.865,swim:0};

test('The fingers fold into mirrored palms according to each elbow, without accumulating rotations',()=>{
  const {get,grip}=rig();
  const finger=get('LeftHandMiddle2');
  get('LeftForeArm').rotation.x=-.4;
  get('RightForeArm').rotation.x=-.65;
  grip([{...run,run:0}]);
  ok(angle(finger)>.08&&angle(finger)<.11);
  ok(angle(get('RightHandMiddle2'))>angle(finger));
  for(const side of ['Left','Right'])get(side+'ForeArm').rotation.x=-1.2;
  grip([run]);
  ok(angle(finger)>.51&&angle(finger)<.57);
  const pose=finger.quaternion.toArray();
  grip([run]);
  deepEqual(finger.quaternion.toArray(),pose);
  for(const [side,s] of [['Left',1],['Right',-1]]){
    for(let i=1;i<=3;i++){
      let previous=0;
      for(const digit of ['Thumb','Index','Middle','Ring','Pinky']){
        const bone=get(side+'Hand'+digit+i);
        const dir=new Vector3(0,-1,0).applyQuaternion(bone.quaternion);
        ok(digit==='Thumb'?dir.z<0:s*dir.x<0);
        ok(angle(bone)>previous&&angle(bone)<.7);
        previous=angle(bone);
      }
    }
  }
});

test('Grip releases on idle, swimming and driver removal, preserving authored fingers',()=>{
  const {get,grip}=rig();
  const finger=get('LeftHandIndex1');
  for(const stop of [undefined,[],[{...run,motion:0}],[{...run,swim:.3}],[{...run,resting:true}]]){
    grip([run]);
    ok(angle(finger)>0);
    grip(stop);
    ok(angle(finger)===0);
  }
  grip([run]);
  finger.rotation.y=.35;
  const keyed=finger.quaternion.toArray();
  grip([run]);
  deepEqual(finger.quaternion.toArray(),keyed);
  ok(angle(get('LeftHandPinky1'))===0);
  ok(angle(get('RightHandPinky1'))>0);
  grip.restore();
  ok(angle(get('RightHandPinky1'))===0);
  deepEqual(finger.quaternion.toArray(),keyed);
  bindGrip(new Group())([run]);
});
