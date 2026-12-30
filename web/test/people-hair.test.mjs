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

test('front follicles follow the skin and the sun samples the same curves within the card budget',async()=>{
  const {head,hair,gltf,attrs,camera,scene}=setup();
  hair.material.map={name:'atlas'};
  hair.material.alphaTest=.4;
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
  // The shadow renderer copies these flags before compiling the depth
  // program. A curve proxy has no UV stream for the ribbon atlas.
  ok(!proxy.material.map&&!proxy.material.alphaTest);
  equal(hair.material.map.name,'atlas');
  equal(hair.material.alphaTest,.4);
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
  const {guide,mobility}=body.geometry.attributes;
  const core=body.getObjectByName('People follicle groups');
  equal(core.geometry.attributes.guide,guide);
  equal(core.material.defines.PEOPLE_SELECTION,1);
  equal(core.material.uniforms.groom,body.material.uniforms.groom);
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
      equal(body.geometry.attributes.guide,guide);
      equal(body.geometry.attributes.mobility,mobility);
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

test('neighbouring straight guides can slip independently without moving the scalp or the contact lengths',async()=>{
  const {head,gltf,attrs,camera}=setup();
  const source=attrs[0].array,step=.6/65535,count=18;
  // Parallel guides 0.19 mm apart, away from the crown and temple
  // correctives. Vary only the follicle position, not pigment or curl.
  for(let id=0;id<count;id++)for(let k=0;k<20;k++){
    const xyz=[.2+.00019*id,.385,.30-.015*k];
    source.set([...xyz.map(x=>Math.round(x/step)),1000],80*id+4*k);
  }
  // An identical guide under a different draw ID must move identically.
  source.copyWithin(80*count,0,80);
  const original=source.slice(),groom=createPeopleHair(gltf);
  await groom.ready;
  const long=head.getObjectByName('People strands 20');
  const data=long.material.uniforms.curves.value.image.data;
  const length=(array,i)=>Math.hypot(...[0,1,2].map(j=>array[i+j]-array[i-4+j]));
  let slip=0,spans=0;
  for(let id=0;id<count;id++)for(let k=0;k<20;k++){
    const i=80*id+4*k;
    for(let j=0;j<4;j++){
      equal(source[i+j],original[i+j]);
      if(!k||k>=8||j===3)equal(data[i+j],source[i+j]);
      if(!id)equal(data[i+j],data[i+j+80*count]);
    }
    if(!k||k>=9)continue;
    const change=length(data,i)/length(source,i);
    ok(change>.97&&change<1.03);
    const radius=array=>Math.hypot(...[0,1,2].map(j=>array[i+j]*step-[.2,.3,.2][j]));
    ok(radius(data)>=radius(source)-step);
    if(id&&k<6){
      const offset=index=>data[index]-source[index];
      slip+=Math.abs(offset(i)-offset(i-80))*step;
      spans++;
    }
  }
  ok(slip/spans>.00035&&slip/spans<.002);
  for(const z of [.12,5,.3]){
    camera.position.set(0,1.6,z);groom.update(camera,800);
    equal(long.material.uniforms.curves.value.image.data,data);
  }
  groom.dispose();
});

test('nape fibres diverge gradually below knot eight and keep the same path under a different draw ID',async()=>{
  const {head,gltf,attrs}=setup(),source=attrs[0].array;
  const step=.6/65535,count=64;
  // Straight 10 mm edges on the back of the head, spaced by 190 µm.
  // The earlier crown correction ends above the section being measured.
  for(let id=0;id<count;id++)for(let k=0;k<20;k++){
    const xyz=[.194+.00019*id,.415-.010*k,.101];
    source.set([...xyz.map(x=>Math.round(x/step)),1000],80*id+4*k);
  }
  source.copyWithin(80*count,0,80);
  const groom=createPeopleHair(gltf);
  await groom.ready;
  const data=head.getObjectByName('People strands 20').material.uniforms.curves.value.image.data;
  for(let i=0;i<80;i++)equal(data[i],data[80*count+i]);
  const offset=i=>(data[i]-source[i])*step;
  const slope=i=>(offset(i)-offset(i-4))/.010;
  const edge=(a,i)=>Math.hypot(a[i]-a[i-4],a[i+1]-a[i-3],a[i+2]-a[i-2]);
  let divergence=0,slip=0,samples=0;
  for(let id=1;id<count;id++)for(let k=8;k<17;k++){
    const i=80*id+4*k;
    equal(data[i+3],source[i+3]);
    ok(Math.abs(edge(data,i)/edge(source,i)-1)<.03);
    ok(Math.abs(slope(i)-slope(i-4))<.25);
    divergence+=Math.abs(slope(i)-slope(i-80));
    slip+=Math.abs(offset(i)-offset(i-80));
    samples++;
  }
  // Keep the shared fall of the lock. A fixed sideways offset for
  // each strand would pass the spacing check but leave parallel lines.
  ok(slip/samples>.00045&&slip/samples<.0015);
  ok(divergence/samples>.04&&divergence/samples<.14);
  groom.dispose();
});
