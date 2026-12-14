import {deepEqual,equal,ok,throws} from 'node:assert/strict';
import test from 'node:test';
import {PerspectiveCamera,Quaternion,Vector3} from 'three';
import {createCinematic} from '@this-rs/3d/cinematic';

const first={at:0,position:[0,0,4],target:[0,0,0],fov:60,ease:'smooth'};
const second={at:8,position:[4,0,0],target:[0,0,0],fov:40};
const close={at:0,position:[0,0,-2],target:[0,0,0],fov:30};
const fixture=()=>structuredClone({version:1,duration:20,shots:[
  {id:'wide',end:12,fadeOut:2,keys:[first,second]},
  {id:'close',end:20,fadeIn:2,keys:[close]},
]});
const direction=f=>new Vector3(0,0,-1).applyQuaternion(new Quaternion(...f.rotation));
const near=(actual,expected)=>ok(Math.abs(actual-expected)<1e-12,[actual,expected].join(' != '));

test('pure seek, local holds, exact cuts, and a fade through black',()=>{
  const doc=fixture(), c=createCinematic(doc), expected=c.sample(4);
  doc.shots[0].keys[0].position[0]=50;
  c.sample(4).position.fill(100);
  c.sample(20).rotation.fill(0);
  deepEqual(c.sample(4),expected);
  deepEqual(expected.position,[2,0,2]);
  near(expected.fov,50);
  deepEqual(c.sample(2).position,[.625,0,3.375]);
  deepEqual(c.sample(8).position,c.sample(11).position);
  equal(c.sample(11).blackout,.5);
  equal(c.sample(11.999).shot,'wide');
  equal(c.sample(12).shot,'close');
  equal(c.sample(12).blackout,1);
  equal(c.sample(13).blackout,.5);
  equal(c.sample(14).blackout,0);
  deepEqual(c.sample(20),c.sample(14));
});
test('rotation agrees with Three lookAt, and interpolation uses the short arc',()=>{
  const camera=new PerspectiveCamera();
  for(const [position,up] of [
    [[0,0,4],[0,1,0]],[[0,0,-4],[0,1,0]],[[4,0,0],[0,1,0]],
    [[-4,0,0],[0,1,0]],[[0,4,0],[0,0,1]],[[2,4,8],[.2,1,-.2]],
    [[0,0,4],[0,-1,0]],
  ]){
    const doc=fixture();Object.assign(doc.shots[0].keys[0],{position,up});
    const {rotation}=createCinematic(doc).sample(0);
    camera.position.fromArray(position);camera.up.fromArray(up);camera.lookAt(0,0,0);
    near(Math.abs(camera.quaternion.dot(new Quaternion(...rotation))),1);
  }
  const doc=fixture();
  doc.shots[0].keys[0].position=[-.02,0,-4];
  doc.shots[0].keys[1].position=[.02,0,-4];
  const d=direction(createCinematic(doc).sample(4));
  near(d.x,0);near(d.z,1);
});
test('rejects ambiguous times, authoring degeneracy, and ill-formed tracks',()=>{
  for(const bad of [
    d=>d.shots[0].keys[0].at=1,d=>d.shots[0].keys[1].at=0,d=>d.shots[1].end=21,
    d=>d.shots[1].end=19,d=>d.shots[1].id='wide',d=>d.shots[0].fadeOut=13,
    d=>d.shots[0].fadeIn=null,d=>d.shots[0].keys[0].target=[0,0,4],
    d=>d.shots[0].keys[0].up=[0,0,1],d=>d.shots[0].keys[0].fov=180,
    d=>d.shots[0].keys[0].position=[0,,4],d=>d.shots[0].script='unsupported',
    d=>d.shots.push(undefined),
  ]){
    const doc=fixture();bad(doc);throws(()=>createCinematic(doc),/Cinematic:/);
  }
  const c=createCinematic(fixture());
  for(const t of [-1,21,Infinity,NaN,null,'4'])throws(()=>c.sample(t),/sample tick/);
});
