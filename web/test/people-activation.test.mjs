import {test} from 'node:test';
import {ok,deepEqual} from 'node:assert/strict';
import {Bone,Group,Vector3} from 'three';
import {createDaylight} from '@this-rs/3d/three';
import {createAvatar} from '../examples/descent/avatar.js';
import {bindWalker} from '../presentation/people-lead.js';
import {createActivation} from '../presentation/people-activation.js';

// Rounded People link lengths in metres, with the same nonvertical forearms
// and offset ankles as the lead. Drive the complete retargeter without WebGL.
function runner(t){
  const root=new Group(),bones=[];
  function link(parent,name,x,y,z){
    const bone=new Bone();
    bone.name=name;
    bone.position.set(x,y,z);
    parent.add(bone);
    bones.push(bone);
    return bone;
  }
  const hips=link(root,'Hips',0,.964,0);
  let chest=hips;
  for(const name of ['Spine','Spine1','Spine2','Spine3'])chest=link(chest,name,0,.103,0);
  link(link(chest,'Neck',0,.162,0),'Head',0,.055,0);
  for(const [side,s] of [['Left',1],['Right',-1]]){
    const collar=link(chest,side+'Shoulder',s*.025,.060,.094);
    const arm=link(collar,side+'Arm',s*.124,-.043,-.090);
    const elbow=link(arm,side+'ForeArm',s*.024,-.296,-.024);
    link(elbow,side+'Hand',s*.054,-.254,.092);
    const thigh=link(hips,side+'UpLeg',s*.082,-.018,.005);
    const knee=link(thigh,side+'Leg',s*.012,-.413,-.021);
    const foot=link(knee,side+'Foot',s*.013,-.438,-.022);
    link(foot,side+'ToeBase',s*.014,-.051,.132);
  }
  const sun=new Vector3(1,1,1).normalize(),light=createDaylight({sun});
  const avatar=createAvatar({height:()=>0,sun,light}),walk=bindWalker(root);
  t.after(()=>{avatar.dispose();light.dispose();});
  const activation=createActivation(bones);
  let distance=0,last=0;
  function step(elapsed,speed){
    distance+=(elapsed-last)*speed;
    last=elapsed;
    avatar.update({x:0,z:distance,base:0,yaw:-Math.PI,elapsed,distance,speed,swim:0,grounded:true});
    walk(avatar.mesh.material.uniforms.joints.value,avatar.soles);
    activation.update(elapsed,avatar);
  }
  return {avatar,step,activation};
}

test('Both legs brake before contact, absorb load and push off on their own sole',t=>{
  for(const speed of [1.3,3.8]){
    const {avatar,activation,step}=runner(t);
    const sides=[activation.right,activation.left];
    const peaks=sides.map(()=>Array.from({length:5},()=>({value:0})));
    for(let i=0;i<330;i++){
      step(i/120,speed);
      if(i<130)continue;
      sides.forEach((levels,j)=>{
        const {phase,fixed,load,stance}=avatar.soles[j];
        levels.forEach((value,k)=>{
          if(value>peaks[j][k].value)peaks[j][k]={value,phase,fixed,load,stance};
        });
        if(phase>.79&&phase<.84)ok(levels[2]<.06,'no calf push in flight');
        if(phase>.93&&phase<.95)ok(levels[0]>.16,'knee braces before touchdown');
      });
    }
    for(const [quad,ham,calf,glute,arm] of peaks){
      ok(ham.phase>.82&&ham.phase<.96&&!ham.fixed);
      ok(quad.fixed&&glute.fixed&&calf.fixed&&quad.load>.9);
      ok(quad.phase<calf.phase&&glute.phase<calf.phase);
      ok(calf.phase>.8*calf.stance&&calf.phase<calf.stance);
      ok(arm.value>(speed>2?.6:.24));
      ok(quad.value>(speed>2?.68:.38));
    }
  }
});

test('Recruitment is bounded in real time through changes in speed and abrupt braking',t=>{
  for(const hz of [30,60,120]){
    const {activation,step,avatar}=runner(t);
    let previous=new Float32Array(10);
    for(let i=0;i<=hz*4;i++){
      const time=i/hz;
      step(time,time<3?Math.min(time*2.7,4.7):0);
      const values=[...activation.left,...activation.right];
      values.forEach((value,j)=>{
        ok(value>=0&&value<=1);
        const rate=(value-previous[j])*hz;
        ok(rate>=-9.001&&rate<=12.001);
      });
      activation.update(time,avatar);
      deepEqual([...activation.left,...activation.right],values);
      previous=values;
    }
    ok(previous.every(value=>value<1e-6));
  }
});

test('A held pose settles without an oscillator, and a seek discards old velocities',t=>{
  const {activation,avatar,step}=runner(t);
  step(0,3.8);
  step(.02,3.8);
  for(let i=1;i<=200;i++)activation.update(.02+i/60,avatar);
  const held=activation.left.slice();
  ok(held.some(value=>value>.1));
  for(let i=201;i<=300;i++)activation.update(.02+i/60,avatar);
  deepEqual(activation.left,held);
  activation.update(0,undefined);
  deepEqual(activation.left,new Float32Array(5));
  deepEqual(activation.right,new Float32Array(5));
});
