import {test} from 'node:test';
import {equal,ok,rejects} from 'node:assert/strict';
import {BufferAttribute,Group,Matrix4,Mesh,PerspectiveCamera} from 'three';
import {createPeopleHair,peopleHairShadowLayer} from '../presentation/people-hair.js';

function setup(){
  const scene=new Group(),spine=new Group(),head=new Group(),arm=new Group(),hair=new Mesh();
  spine.name='Spine3';
  head.name='Head';
  arm.name='LeftArm';
  hair.name='hair';
  hair.castShadow=true;
  hair.position.y=-1.6;
  head.position.y=1.6;
  scene.add(spine);
  spine.add(head,arm);
  head.add(hair);
  const camera=new PerspectiveCamera(65,1,.05,30);
  const attrs=[],sets=[];
  for(const nodes of [20,5]){
    const count=9200;
    const points=attrs.push(new BufferAttribute(new Uint16Array(count*nodes*4),4,true))-1;
    const teintes=attrs.push(new BufferAttribute(new Uint8Array(count*4),4,true))-1;
    sets.push({noeuds:nodes,de:[-.2,1.3,-.2],grand:.6,vaut:2,points,teintes});
  }
  hair.userData.this={meches:sets};
  const getDependency=async(type,id)=>{
    equal(type,'accessor');
    return attrs[id];
  };
  return {scene,arm,head,hair,camera,attrs,gltf:{scene,parser:{getDependency}}};
}

test('People lead resolves both curve sets, preserves coverage and separates directional shadows',async()=>{
  const {head,arm,hair,camera,gltf}=setup();
  const strands=createPeopleHair(gltf);
  equal(hair.visible,true);
  await strands.ready;
  const [long,short,proxy]=head.children.slice(1);
  const move=z=>{camera.position.set(0,1.6,z);strands.update(camera,800);};
  move(4);
  equal(hair.visible,true);
  ok(!long.visible&&!short.visible&&!proxy.visible);
  move(1);
  ok(long.visible&&short.visible&&proxy.visible&&!hair.visible);
  equal(long.geometry.index.count,6*19);
  equal(short.geometry.index.count,6*4);
  equal(proxy.geometry,hair.geometry);
  equal(proxy.layers.test(camera.layers),false);
  ok(proxy.layers.isEnabled(peopleHairShadowLayer));
  const n=long.geometry.instanceCount,uniforms=long.material.uniforms;
  const total=n*uniforms.widthScale.value;
  move(.6);
  ok(n<long.geometry.instanceCount);
  ok(Math.abs(total-long.geometry.instanceCount*uniforms.widthScale.value)<1e-8);
  head.rotation.y=.35;
  arm.rotation.x=.25;
  move(1);
  const rest=new Matrix4();
  ok(!uniforms.shoulders.value.equals(rest));
  ok(!uniforms.leftArm.value.equals(uniforms.shoulders.value));
  // Stable inside the hysteresis band, in both directions.
  move(1.95);
  ok(long.visible);
  move(3);
  move(1.95);
  ok(!long.visible&&hair.visible);
  move(1);
  let released=0;
  for(const layer of [long,short])
    for(const resource of [layer.geometry,layer.material,layer.material.uniforms.curves.value])
      resource.addEventListener('dispose',()=>released++);
  proxy.customDepthMaterial.addEventListener('dispose',()=>released++);
  hair.geometry.addEventListener('dispose',()=>released++);
  strands.dispose();
  strands.dispose();
  equal(released,7);
  equal(head.children.length,1);
  ok(hair.visible);
});

test('a late or invalid People hair set leaves the authored ribbons intact',async()=>{
  const {head,hair,gltf,attrs}=setup();
  const abandoned=createPeopleHair(gltf);
  abandoned.dispose();
  await abandoned.ready;
  equal(head.children.length,1);
  attrs[3].normalized=false;
  await rejects(createPeopleHair(gltf).ready,/Invalid People/);
  equal(head.children.length,1);
  ok(hair.visible);
  delete hair.userData.this;
  const stage=createPeopleHair(gltf);
  await stage.ready;
  stage.update();
  stage.dispose();
  ok(hair.visible);
});
