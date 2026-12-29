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

test('the upload redirects temple tips along the jaw without shortening or mutating the GLB',async()=>{
  const {head,hair,gltf,attrs}=setup(),source=attrs[0].array;
  const scale=65535/.6;
  for(let i=0;i<20;i++){
    const xyz=[.27-Math.max(0,i-12)*.009,.35-.006*i,.26];
    source.set([...xyz.map(x=>Math.round(x*scale)),1234],4*i);
  }
  const saved=source.slice(0,80),original=hair.material;
  const strands=createPeopleHair(gltf);
  await strands.ready;
  const data=head.children[1].material.uniforms.curves.value.image.data;
  const length=(array,j)=>Math.hypot(...[0,1,2].map(k=>array[j+k]-array[j+k-4]));
  for(let j=4;j<80;j+=4){
    equal(data[j+3],1234);
    ok(Math.abs(length(data,j)-length(saved,j))<3);
    equal(source[j],saved[j]);
  }
  ok(data[76]>.25*scale&&data[77]<saved[77]);
  strands.dispose();
  equal(hair.material,original);
  equal(hair.customDepthMaterial,undefined);
});

test('age follows the same live uniform through curve and ribbon LODs',async()=>{
  const {head,hair,gltf}=setup(),age={value:0};
  const strands=createPeopleHair(gltf,age);
  await strands.ready;
  const shader={uniforms:{},vertexShader:'#include <begin_vertex>',fragmentShader:'#include <color_fragment>'};
  hair.material.onBeforeCompile(shader);
  age.value=.8;
  equal(shader.uniforms.softAge,age);
  for(const layer of head.children.slice(1,3))equal(layer.material.uniforms.softAge,age);
  strands.dispose();
  const standard=createPeopleHair(gltf);
  await standard.ready;
  equal(head.children[1].material.uniforms.softAge.value,0);
  standard.dispose();
});

test('front follicles follow the skin and the sun samples the same curves within the card budget',async()=>{
  const {head,hair,gltf,attrs,camera,scene}=setup();
  hair.userData.this.meches.length=1;
  hair.geometry.setIndex(new Array(2*19*6).fill(0));
  const face=new Mesh();
  face.material.name='face';
  face.geometry.setAttribute('position',new BufferAttribute(new Float32Array([
    -.03,1.67,.11, .03,1.67,.11, 0,1.75,.09,
  ]),3));
  face.geometry.setIndex([0,1,2]);
  scene.add(face);
  for(let i=0;i<20;i++){
    const xyz=[.2,.405+i*.001,.301];
    attrs[0].array.set([...xyz.map(x=>Math.round(x*65535/.6)),30000],4*i);
  }
  const strands=createPeopleHair(gltf);
  await strands.ready;
  camera.position.z=.5;
  strands.update(camera,800);
  const fine=head.getObjectByName('People hairline');
  const proxy=head.getObjectByName('People hair shadow');
  const long=head.getObjectByName('People strands 20');
  equal(proxy.geometry.instanceCount,2);
  const shader={uniforms:{}};
  proxy.customDepthMaterial.onBeforeCompile(shader);
  equal(shader.uniforms.curves,long.material.uniforms.curves);
  equal(fine.geometry.instanceCount,5);
  const data=fine.material.uniforms.curves.value.image.data;
  const roots=new Set();
  for(let i=0;i<100;i+=20){
    roots.add(data[i]);
    for(const k of [0,2]){
      const y=1.3+data[i+4*k+1]*.6/65535;
      const z=-.2+data[i+4*k+2]*.6/65535;
      const skin=.11-.25*(y-1.67);
      if(k===0)ok(z<skin&&z>skin-.00015);
      else ok(z>skin);
    }
  }
  equal(roots.size,5);
  strands.dispose();
  equal(head.children.length,1);
});

test('crown sampling rounds a high corner while preserving roots, tips and strip budget',async()=>{
  const {head,gltf,attrs}=setup(),source=attrs[0].array;
  for(let k=0;k<20;k++){
    const xyz=[.2+k*.004,k===4?.478:.45,.23-k*.007];
    source.set([...xyz.map(x=>Math.round(x*65535/.6)),30000],4*k);
  }
  const original=source.slice(0,80),strands=createPeopleHair(gltf);
  await strands.ready;
  const long=head.getObjectByName('People strands 20');
  const data=long.material.uniforms.curves.value.image.data;
  equal(long.geometry.index.count,6*19);
  for(let i=0;i<80;i++){
    equal(source[i],original[i]);
    if(i<4||i>=76||i%4===3)equal(data[i],original[i]);
  }
  const peak=Math.max(...Array.from({length:20},(_,k)=>data[k*4+1]));
  ok(peak<original[17]&&peak>original[1]);
  ok(data[4]<original[4]);
  strands.dispose();
});

test('exposed fibres subdivide only the outer layer, keeping guide IDs, dyes and LOD coverage',async()=>{
  const {head,hair,gltf,attrs,camera}=setup();
  hair.userData.this.meches.length=1;
  const [points,colours]=attrs,scale=65535/.6;
  for(const id of [3,6500]){
    for(let k=0;k<20;k++){
      const xyz=[.274,.41-k*.017,.226];
      points.array.set([...xyz.map(x=>Math.round(x*scale)),26500],80*id+4*k);
    }
    colours.array.set([88,45,34,120],4*id);
  }
  const strands=createPeopleHair(gltf);
  await strands.ready;
  const body=head.getObjectByName('People strands 20'),wisps=head.getObjectByName('People flyaways');
  equal(wisps.material.uniforms.curves,body.material.uniforms.curves);
  equal(wisps.material.depthWrite,false);
  equal(wisps.geometry.index.count,2*body.geometry.index.count);
  equal(wisps.geometry.attributes.guide.array[0],3);
  equal(wisps.geometry.attributes.dye.array[0],88);
  equal(body.geometry.attributes.guide.array[3],4);
  const position=body.material.uniforms.curves.value.image.data;
  const jaw=80*3+4*10;
  ok(position[jaw]>points.array[jaw]+.01*scale);
  equal(position[80*3],points.array[80*3]);
  equal(position[80*3+76],points.array[80*3+76]);
  for(const [z,count] of [[1,1],[.3,2],[5,0]]){
    camera.position.z=z;
    strands.update(camera,800);
    equal(wisps.visible,count>0);
    if(wisps.visible){
      equal(wisps.geometry.instanceCount,count);
      const total=body.geometry.instanceCount+count;
      ok(Math.abs(total*body.material.uniforms.widthScale.value-18400)<1e-8);
    }
  }
  let released=0;
  for(const resource of [wisps.geometry,wisps.material,body.material.uniforms.curves.value])
    resource.addEventListener('dispose',()=>released++);
  strands.dispose();
  equal(released,3);
  equal(head.children.length,1);
});

test('the neck, shoulder cap and sleeve fit the body and follow their bones in colour and shadow LODs',async()=>{
  const {scene,arm,hair,camera,head,gltf}=setup();
  const body=new Mesh(),neck=new Group();
  neck.name='Neck';
  neck.position.y=1.545;
  body.name='body';
  arm.position.set(.16,1.4,-.04);
  body.geometry.setAttribute('position',new BufferAttribute(new Float32Array([
    .16,1.418,-.082,.16,1.418,.034,
    .168,1.335,-.08,.168,1.335,.02,
  ]),3));
  scene.add(body,neck);
  const groom=createPeopleHair(gltf);
  await groom.ready;
  const [long,short,proxy]=head.children.slice(1);
  camera.position.set(0,1.6,1);
  groom.update(camera,800);
  const {contacts,ends}=long.material.uniforms;
  const [throat,,inner,cap,sleeve]=contacts.value;
  ok(Math.abs(cap.w-.060)<1e-6&&Math.abs(sleeve.w-.052)<1e-6);
  equal(short.material.uniforms.contacts,contacts);
  for(const material of [hair.material,hair.customDepthMaterial,proxy.customDepthMaterial]){
    const shader={uniforms:{},vertexShader:'#include <begin_vertex>',fragmentShader:'#include <color_fragment>'};
    material.onBeforeCompile(shader);
    equal(shader.uniforms.contacts,contacts);
    equal(shader.uniforms.ends,ends);
    ok(shader.vertexShader.includes('slideHair('));
  }
  const lastInner=inner.clone(),lastSleeve=sleeve.clone(),lastCap=cap.clone();
  arm.rotation.x=.8;
  neck.position.x=.01;
  camera.position.z=4;
  groom.update(camera,800,1/60);
  ok(hair.visible);
  ok(Math.abs(throat.x-.01)<1e-6);
  ok(lastInner.equals(inner));
  ok(Math.abs(sleeve.z-lastSleeve.z)>.03);
  ok(Math.abs(cap.y-lastCap.y)>.005);
  equal(lastCap.w,cap.w);
  groom.dispose();
});

test('adjacent short and long temple locks meet smoothly and share one optical volume',async()=>{
  const {head,hair,gltf,attrs}=setup(),points=attrs[0].array;
  hair.userData.this.meches.length=1;
  const scale=65535/.6;
  for(let i=0;i<2;i++){
    for(let k=0;k<20;k++){
      const xyz=[.274,.41-k*.0108,.226];
      if(k===19)xyz[1]=.205+(i?-.0003:.0003);
      points.set([...xyz.map(x=>Math.round(x*scale)),i?26000:5000],80*i+4*k);
    }
  }
  const strands=createPeopleHair(gltf);
  await strands.ready;
  const dense=head.getObjectByName('People strands 20'),loose=head.getObjectByName('People flyaways');
  const {curves,groom}=dense.material.uniforms;
  const data=curves.value.image.data;
  const cheek=4*15;
  ok(Math.abs(data[cheek]-data[80+cheek])<.0005*scale);
  ok(data[cheek]>points[cheek]&&data[cheek]<points[cheek]+.014*scale);
  equal(groom,loose.material.uniforms.groom);
  equal(groom.value.image.data.byteLength,1024*1024);
  let released=0;
  groom.value.addEventListener('dispose',()=>released++);
  strands.dispose();
  equal(released,1);
});
