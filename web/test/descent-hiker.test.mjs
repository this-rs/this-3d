import {test} from 'node:test';
import {equal,ok} from 'node:assert/strict';
import * as T from 'three';
import {createDaylight} from '@this-rs/3d/three';
import {createHiker} from '../examples/descent/hiker.js';

test('Nadir hiker plants both soles on sloped ground and breathes in one bounded draw',()=>{
  const sun=new T.Vector3(.748,.36,-.567).normalize();
  const light=createDaylight({sun});
  const height=(x,z)=>3+.14*x+.19*z;
  const hiker=createHiker({x:4,z:-7,yaw:Math.PI-.48,height,sun,light});
  const {mesh}=hiker,{geometry:g,material}=mesh;
  equal(mesh.children.length,0);
  equal(g.groups.length,0);
  ok(g.index.count>0 && g.index.count<3*16000);
  ok(mesh.frustumCulled);
  const {position,normal,tint,exposure}=g.attributes;
  for(const a of [position,normal,tint,exposure]){
    equal(a.count,position.count);
    ok(a.array.every(Number.isFinite));
  }
  ok(g.index.array.every(i=>i<position.count));
  ok(exposure.array.every(v=>v>=0&&v<=1));
  ok(exposure.array.includes(0)&&exposure.array.includes(1));
  equal(material.uniforms.sun,light.uniforms.sun);
  const contact=[0,0],p=new T.Vector3();
  mesh.updateMatrixWorld();
  for(let i=0;i<position.count;i++){
    p.fromBufferAttribute(position,i).applyMatrix4(mesh.matrixWorld);
    const gap=p.y-height(p.x,p.z);
    ok(gap>=-.00401);
    if(Math.abs(gap+.004)<.00001)contact[Number(position.getX(i)>0)]++;
  }
  ok(contact.every(count=>count>=12));
  hiker.update(1.7,1);
  ok(mesh.visible && material.uniforms.breath.value>0);
  hiker.update(450,0);
  equal(mesh.visible,false);
  const camera=new T.PerspectiveCamera();
  camera.position.set(200,2,0);
  hiker.update(1.7,0,camera);
  equal(mesh.visible,false);
  camera.position.set(0,2,0);
  hiker.update(1.7,0,camera);
  ok(mesh.visible);
  let disposed=0;
  for(const a of [g,material,light.material])a.addEventListener('dispose',()=>disposed++);
  hiker.dispose();
  equal(disposed,2);
  light.dispose();
  equal(disposed,3);
});

function setup(t,yaw=0) {
  const sun=new T.Vector3(.748,.36,-.567).normalize();
  const light=createDaylight({sun});
  const hiker=createHiker({x:0,z:0,yaw,height:()=>0,sun,light});
  t.after(()=>{hiker.dispose();light.dispose();});
  hiker.update(1.7,0);
  return hiker;
}

// Reach with a single leading palm. The elbow, chest and feet remain
// behind it so the contact time can be checked against one exact radius.
function hand(x,y,z) {
  return Array.from({length:14},(_,i)=>new T.Vector3(x,y,z+(i===0?0:i===9?.37:1)));
}

test('the hiker adds a shadow, never a planar obstacle, and gaps beneath the arms stay open',async t=>{
  const {createGrove}=await import('../examples/descent/grove.js');
  const {elevation}=await import('../examples/descent/site.js');
  const {mesh,body}=setup(t);
  const grove=createGrove(elevation,mesh.material.uniforms.sun.value);
  t.after(()=>grove.dispose());
  const before=grove.obstacles.length;
  grove.placeHiker(mesh);
  equal(grove.obstacles.length,before);
  equal(body.sweep(hand(-.254,.39,.44)),null);
  const hit=body.sweep(hand(-.254,1.332,.44));
  equal(hit.member,0);
  equal(hit.other,'leftArm');
  ok(Math.abs(hit.penetration-(.081+.045-(.44-.368)))<1e-8);
  equal(body.sweep(hand(-.254,1.332,.44),0,0,0,0,0,.2),null);
  equal(body.sweep(hand(-.254,1.332,.44),0,2,0),null);
});

test('swept 3D capsules stop the palm on the nearer sleeve, pack, knee or binoculars',t=>{
  const {body}=setup(t);
  const hit=body.sweep(hand(-.254,1.332,2),0,0,0,0,0,-4);
  equal(hit.other,'leftArm');
  equal(hit.member,0);
  ok(Math.abs(hit.fraction-(2-.368-.081-.045)/4)<1e-8);
  ok(Math.abs(hit.nz-1)<1e-8);
  equal(body.sweep(hand(-.215,1.42,1),0,0,0,0,0,-1).other,'leftForearm');
  equal(body.sweep(hand(-.136,.518,1),0,0,0,0,0,-1).other,'leftThigh');
  equal(body.sweep(hand(.076,1.718,1),0,0,0,0,0,-1).other,'rightBarrel');
  const back=hand(.12,1.23,1).map(p=>{p.z*=-1;return p;});
  ok(/pack/i.test(body.sweep(back,0,0,0,0,0,1).other));
  const vertical=hand(.076,1.96,.413);
  ok(body.sweep(vertical,0,0,0,0,-1,0).ny>.9);
});

test('an off-axis impulse moves the struck elbow, loads the trunk and decays independently of display rate',t=>{
  const yaw=.842,axis=new T.Vector3(Math.sin(yaw),0,Math.cos(yaw));
  const points=hand(-.254,1.332,1).map(p=>p.applyAxisAngle(new T.Vector3(0,1,0),yaw));
  let reference;
  for(const fps of [20,60]){
    const hiker=setup(t,yaw),{body,mesh}=hiker;
    const sweep=()=>body.sweep(points,0,0,0,-axis.x,0,-axis.z);
    const first=sweep(),start=first.fraction;
    equal(body.impact(first,axis.x,0,axis.z),0);
    equal(body.active,false);
    const hit=sweep();
    const impulse=body.impact(hit,-2.5*axis.x,0,-2.5*axis.z);
    ok(impulse>4&&impulse<8);
    equal(body.impact(hit,-2.5*axis.x,0,-2.5*axis.z),0);
    for(let i=1;i<=fps/20;i++)hiker.update(1.7,i/fps);
    ok(body.active);
    const {recoil,twist}=mesh.material.uniforms;
    const [trunk,head,left,right,knee]=recoil.value;
    ok(left.z<-.018&&trunk.z<-.003&&twist.value<-.005);
    ok(Math.abs(left.x)<1e-9);
    equal(right.lengthSq()+head.lengthSq()+knee.lengthSq(),0);
    const next=sweep().fraction;
    ok(next-start>.021&&next-start<.04);
    if(reference!==undefined)ok(Math.abs(next-reference)<1e-8);
    reference=next;
    for(let i=fps/20+1;i<=fps*2;i++)hiker.update(1.7,i/fps);
    equal(body.active,false);
    equal(twist.value,0);
    ok(recoil.value.every(p=>p.lengthSq()===0));
  }
});

test('a toe hit loads the corresponding knee without translating the soles',t=>{
  const hiker=setup(t),{body,mesh}=hiker;
  const hit=body.sweep(hand(-.176,.063,1),0,0,0,0,0,-1);
  equal(hit.other,'leftBoot');
  ok(body.impact(hit,0,0,-2)>0);
  hiker.update(1.7,.04);
  const [,,,,left,right]=mesh.material.uniforms.recoil.value;
  ok(left.z<-.0005);
  equal(right.lengthSq(),0);
  const {position,response}=mesh.geometry.attributes;
  for(let i=0;i<position.count;i++){
    if(position.getY(i)<.008)equal(response.getX(i)+response.getY(i)+response.getZ(i),0);
  }
  hiker.update(1.7,0);
  equal(body.active,false);
  equal(left.lengthSq(),0);
});
