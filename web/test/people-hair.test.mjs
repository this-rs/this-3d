import {test} from 'node:test';
import {equal,ok,rejects} from 'node:assert/strict';
import {BufferAttribute,Group,Matrix4,Mesh,OrthographicCamera,PerspectiveCamera,Vector3,Vector4} from 'three';
import {createFaceSun} from '../presentation/people-sun.js';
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

test('strand coverage uses the projected pixel diameter without widening the light pass',async()=>{
  const {head,gltf,camera}=setup();
  const strands=createPeopleHair(gltf);
  await strands.ready;
  const layer=head.children[1],light=layer.faceShadow(),{material}=layer;
  equal(material.defines.PEOPLE_STRAND_FILTER,1);
  equal(light.material.defines.PEOPLE_STRAND_FILTER,undefined);
  equal(material.transparent,true);
  equal(material.forceSinglePass,true);
  for(const view of [camera,new OrthographicCamera(-1,1,1,-1,.05,30)]){
    for(const depth of [.5,1.3]){
      view.position.set(0,1.6,depth);
      strands.update(view,960);
      const projection=view.projectionMatrix;
      const clip=new Vector4(0,.0001,-depth,1).applyMatrix4(projection);
      const pixels=material.uniforms.focalPixels.value*.0001/clip.w;
      ok(pixels>0&&pixels<1);
      ok(Math.abs(pixels-480*clip.y/clip.w)<1e-8);
    }
  }
  light.geometry.dispose();light.material.dispose();strands.dispose();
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

test('the portrait depth sample keeps a fixed follicle budget and sight-independent coverage',async()=>{
  const {head,gltf,camera}=setup();
  const strands=createPeopleHair(gltf);
  await strands.ready;
  const long=head.children[1],sample=long.faceShadow();
  const {geometry,material}=sample;
  const count=geometry.instanceCount;
  ok(count<9200);
  equal(material.uniforms.curves,long.material.uniforms.curves);
  for(const z of [.3,1.3]){
    camera.position.set(0,1.6,z);strands.update(camera,800);
    ok(Math.abs(count*material.uniforms.widthScale.value-
      long.geometry.instanceCount*long.material.uniforms.widthScale.value)<1e-8);
  }
  equal(material.colorWrite,false);
  geometry.dispose();material.dispose();strands.dispose();
});

test('the local sun map shades strands once and owns only its sample geometry and depth materials',async()=>{
  const {head,gltf,camera}=setup();
  const strands=createPeopleHair(gltf);
  await strands.ready;
  const sun=createFaceSun(gltf.scene);
  camera.position.set(0,1.6,1);
  strands.update(camera,800);
  let released=0;
  const renderer={getRenderTarget(){},setRenderTarget(){},autoClear:true,autoClearDepth:true,
    render(scene){
      equal(scene.children.length,2);
      for(const sample of scene.children){
        equal(sample.material.colorWrite,false);
        for(const resource of [sample.material,sample.geometry])
          resource.addEventListener('dispose',()=>released++);
      }
    }};
  sun.shade(renderer,camera,800,new Vector3(.3,1,.1));
  const long=head.children[1],bundle=long.getObjectByName('People follicle groups');
  for(const key of ['faceDepth','faceDirectionWorld','faceBlend','faceProjection','shadowRange'])
    equal(bundle.material.uniforms[key],long.material.uniforms[key]);
  for(const layer of head.children.slice(1,3)){
    equal(layer.material.uniforms.faceDepth,sun.uniforms.faceDepth);
    equal(layer.material.uniforms.faceBlend.value,1);
    equal(layer.material.uniforms.shadowRange.value,.64);
  }
  sun.dispose();
  equal(released,4);
  strands.dispose();
});

test('portrait spline budget tracks projected head size and never leaks into the sun pass',async()=>{
  const {head,gltf,camera}=setup();
  const strands=createPeopleHair(gltf);
  await strands.ready;
  const [long,short]=head.children.slice(1);
  const light=long.faceShadow();
  const coarse=long.geometry;
  let fine;
  for(const [z,cuts] of [[1,1],[.39,2],[.16,3],[.08,4],[.4,2],[1,1]]){
    camera.position.set(0,1.6,z);
    strands.update(camera,800);
    equal(long.material.uniforms.cuts.value,cuts);
    equal(short.material.uniforms.cuts.value,1);
    equal(light.material.uniforms.cuts.value,1);
    equal(light.geometry.index.count,6*19);
    if(cuts===1)equal(long.geometry,coarse);
    else{
      fine??=long.geometry;
      equal(long.geometry,fine);
      equal(fine.drawRange.count,cuts*6*(19+4+4));
      equal(fine.getAttribute('dye'),coarse.getAttribute('dye'));
      const {start,count}=fine.drawRange;
      equal(fine.index.getX(start+cuts*6*19-2),2*cuts*19+1);
      equal(fine.index.getX(start+count-2),2*(160+cuts*4)+1);
      for(let j=start;j<start+count;j+=3){
        const lane=i=>Math.floor(fine.index.getX(i)/160);
        equal(lane(j),lane(j+1));
        equal(lane(j),lane(j+2));
      }
    }
    equal(light.material.uniforms.split.value,0);
    equal(short.material.uniforms.split.value,0);
    const w=long.material.uniforms.split.value;
    ok(w>=0&&w<=.5);
    if(cuts===1)equal(w,0);
    if(cuts>=3)equal(w,.5);
  }
  let released=0;
  fine.addEventListener('dispose',()=>released++);
  strands.dispose();
  equal(released,1);
  light.geometry.dispose();light.material.dispose();
});
