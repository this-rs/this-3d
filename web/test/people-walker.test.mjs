import {test} from 'node:test';
import {ok,throws} from 'node:assert/strict';
import {Bone,Group,Quaternion,Vector3} from 'three';
import {createDaylight} from '@this-rs/3d/three';
import {createAvatar} from '../examples/descent/avatar.js';
import {bindWalker} from '../presentation/people-lead.js';

// Lead runner joints in metres, rounded to the nearest millimetre. The
// nonvertical forearms and the unequal thigh/shin lengths are intentional.
function runner(){
  const root=new Group();
  function add(parent,name,x,y,z){
    const bone=new Bone();
    bone.name=name;
    bone.position.set(x,y,z);
    parent.add(bone);
    return bone;
  }
  const hips=add(root,'Hips',0,.964,-.002);
  const waist=add(hips,'Spine',0,.019,-.031);
  const lower=add(waist,'Spine1',0,.108,.009);
  const upper=add(lower,'Spine2',0,.106,-.029);
  const chest=add(upper,'Spine3',0,.180,.001);
  const neck=add(chest,'Neck',0,.162,.023);
  add(neck,'Head',0,.055,.022);
  for(const [side,s] of [['Left',1],['Right',-1]]){
    const collar=add(chest,side+'Shoulder',s*.025,.060,.094);
    const arm=add(collar,side+'Arm',s*.124,-.043,-.090);
    const forearm=add(arm,side+'ForeArm',s*.024,-.296,-.024);
    add(forearm,side+'Hand',s*.054,-.254,.092);
    const thigh=add(hips,side+'UpLeg',s*.082,-.018,.005);
    const shin=add(thigh,side+'Leg',s*.012,-.413,-.021);
    const foot=add(shin,side+'Foot',s*.013,-.438,-.022);
    add(foot,side+'ToeBase',s*.014,-.051,.132);
  }
  return root;
}

test('People lead keeps the planted ball, limb lengths, arm swing and chest pitch across a stride',t=>{
  for(const [speed,grade,start] of [[0,0,0],[1.3,0,0],[3.8,.14,.27],[5.5,-.10,-.31]]){
    const root=runner(),walk=bindWalker(root),lengths=[];
    root.traverse(bone=>{
      if(bone.isBone&&bone.name!=='Hips')lengths.push([bone,bone.position.length()]);
    });
    const sun=new Vector3(1,1,1).normalize(),light=createDaylight({sun});
    const height=(x,z)=>grade*(.38*x+z);
    const actor=createAvatar({height,sun,light}),matrices=actor.mesh.material.uniforms.joints.value;
    t.after(()=>{actor.dispose();light.dispose();});
    const sides=['Left','Right'].map((side,i)=>{
      const toe=root.getObjectByName(side+'ToeBase');
      return {toe,hand:root.getObjectByName(side+'Hand'),s:i===0?1:-1,id:i===0?13:7,
        sole:actor.soles[1-i],pad:toe.getWorldPosition(new Vector3()).y};
    });
    let rolling=false,planted=0,x=0,z=0;
    for(let i=0;i<100;i++){
      const elapsed=i/60,distance=speed*elapsed,yaw=start*(1+Math.sin(elapsed*1.6));
      x-=Math.sin(yaw)*speed/60;
      z-=Math.cos(yaw)*speed/60;
      actor.update({x,z,base:height(x,z),yaw,elapsed,distance,speed,swim:0});
      walk(matrices,actor.soles);
      root.position.copy(actor.mesh.position);
      root.quaternion.copy(actor.mesh.quaternion);
      root.updateMatrixWorld(true);
      for(const [bone,length] of lengths){
        ok(Math.abs(bone.position.length()-length)<1e-8);
        ok(Math.abs(bone.quaternion.length()-1)<1e-6);
      }
      for(const [name,id] of [['Head',2],['Spine3',1],['LeftShoulder',1],['RightShoulder',1]]){
        const q=root.getObjectByName(name).getWorldQuaternion(new Quaternion());
        const target=new Quaternion().setFromRotationMatrix(matrices[id]).premultiply(root.quaternion);
        ok(q.angleTo(target)<1e-6);
      }
      for(const {toe,hand,id,s,sole,pad} of sides){
        // The ball stays over its physical probe through toe-off even as
        // the heel rises. On a slope, only the pitch above the grade rolls.
        if(sole.fixed){
          const ball=toe.localToWorld(new Vector3(0,-pad,0));
          ok(ball.distanceTo(sole.ball)<1e-5,'ball follows the contact probe');
          planted++;
          if(sole.pitchDelta>.24)rolling=true;
        }
        const target=new Vector3(s*.186,.85,0).applyMatrix4(matrices[id]).applyMatrix4(root.matrixWorld);
        const wrist=hand.getWorldPosition(new Vector3());
        ok(wrist.distanceTo(target)<.057,'the resting bend is not added twice');
      }
    }
    ok(planted>20);
    if(speed>0)ok(rolling);
  }
});

test('People lead reports an incomplete skeleton at bind time',()=>{
  const root=runner();
  root.getObjectByName('RightLeg').removeFromParent();
  throws(()=>bindWalker(root),/Missing People joint RightLeg/);
});

test('Running knees retain flexion through late swing and contact without a jump at full reach',t=>{
  for(const speed of [3.8,5.5]){
    const root=runner(),walk=bindWalker(root);
    const sun=new Vector3(1,1,1).normalize(),light=createDaylight({sun});
    const actor=createAvatar({height:()=>0,sun,light});
    t.after(()=>{actor.dispose();light.dispose();});
    const legs=['Left','Right'].map(side=>({
      knee:root.getObjectByName(side+'Leg'),foot:root.getObjectByName(side+'Foot'),
      min:Infinity,max:0,previous:undefined,change:undefined,
    }));
    const axis=new Vector3();
    for(let i=0;i<300;i++){
      const elapsed=i/120,distance=speed*elapsed;
      actor.update({x:0,z:distance,yaw:-Math.PI,base:0,elapsed,distance,speed,swim:0,grounded:true});
      walk(actor.mesh.material.uniforms.joints.value,actor.soles);
      if(i<90)continue;
      for(const leg of legs){
        const {knee,foot}=leg;
        const bend=knee.position.angleTo(axis.copy(foot.position).applyQuaternion(knee.quaternion));
        leg.min=Math.min(leg.min,bend);
        leg.max=Math.max(leg.max,bend);
        if(leg.previous!==undefined){
          const change=bend-leg.previous;
          ok(Math.abs(change)<.21,'no snap into extension at 120 Hz');
          if(leg.change!==undefined)ok(Math.abs(change-leg.change)<.17,'smooth reversal');
          leg.change=change;
        }
        leg.previous=bend;
      }
    }
    for(const {min,max} of legs){
      ok(min>.20&&min<.45,'leave a small bend without a crouch');
      ok(max>1.8,'preserve the folded recovery leg');
    }
  }
});
