import {test} from 'node:test';
import {deepEqual,equal,ok} from 'node:assert/strict';
import {Vector3} from 'three';
import {createDaylight} from '@this-rs/3d/three';
import {createAvatar} from '../examples/descent/avatar.js';
import {finish} from '../examples/descent/hiker-surface.js';

function setup(t){
  const sun=new Vector3(.65,.55,.42).normalize(),light=createDaylight({sun});
  const actor=createAvatar({height:()=>0,sun,light});
  t.after(()=>{actor.dispose();light.dispose();});
  return actor;
}

test('People LODs preserve the lip seal, corneas, hair coverage and blink on the wet head',t=>{
  const actor=setup(t),{mesh}=actor;
  const probe=new Vector3(0,1.604,.133),v=new Vector3();
  let last=0;
  for(const [options,budget] of [[{},10000],[{close:true},20000],[{portrait:true},30000]]){
    actor.selectOutfit(options);
    const g=mesh.geometry,{position,normal,tint,rig,filmRig,materialTag,digits}=g.attributes;
    equal(mesh.children.length,0);
    equal(g.groups.length,0);
    ok(g.index.count>last&&g.index.count<budget*3);
    last=g.index.count;
    ok(g.index.array.every(i=>i<position.count));
    for(const attr of Object.values(g.attributes)){
      equal(attr.count,position.count);
      ok(attr.array.every(Number.isFinite));
    }
    const lids=[0,0],eyes=[0,0];
    let lip=Infinity,hair=0,neck=0;
    for(let i=0;i<position.count;i++){
      if(rig.getX(i)===1&&rig.getY(i)===2)neck++;
      if(rig.getX(i)!==2)continue;
      equal(filmRig.getX(i),2);
      equal(filmRig.getY(i),2);
      v.fromBufferAttribute(position,i);
      const side=v.x>0?1:0,kind=materialTag.getX(i);
      if(kind===finish.smooth&&tint.getW(i)<.25&&v.y>1.64&&v.y<1.7)eyes[side]++;
      if(kind!==finish.skin)continue;
      lip=Math.min(lip,v.distanceTo(probe));
      if(materialTag.getY(i)>70)hair++;
      if(digits.getY(i)<-.005)lids[side]++;
      ok(Math.abs(v.fromBufferAttribute(normal,i).length()-1)<.01);
    }
    ok(lip<.003,'lips within 3 mm of the fluid probe');
    ok(eyes.every(n=>n>40)&&lids.every(n=>n>0));
    ok(hair>100&&neck>0);
  }
});

test('changing portrait distance reuses the fitted mesh without advancing the pose or contacts',t=>{
  const actor=setup(t),{mesh}=actor,{joints,blink}=mesh.material.uniforms;
  const state={x:-1,z:2,yaw:.24,base:0,swim:0,speed:.7,distance:1.4,elapsed:1.79,portrait:true};
  actor.update(state);
  const portrait=mesh.geometry;
  ok(blink.value>.95);
  const snapshot=()=>structuredClone([actor.points,actor.soles,joints.value,blink.value]);
  const before=snapshot();
  actor.selectOutfit({wetsuit:true,portrait:true});
  const suit=mesh.geometry;
  actor.selectOutfit({wetsuit:true,close:true});
  equal(mesh.geometry,suit);
  actor.selectOutfit({portrait:true});
  equal(mesh.geometry,portrait);
  deepEqual(snapshot(),before);
  actor.update({...state,elapsed:2.1});
  equal(blink.value,0);
  equal(mesh.geometry,portrait);
});
