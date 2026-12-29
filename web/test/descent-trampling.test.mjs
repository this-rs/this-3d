import test from 'node:test';
import {deepEqual,equal,ok} from 'node:assert/strict';
import {Group,PerspectiveCamera} from 'three';
import {createTrampling} from '../examples/descent/trampling.js';
import {createMeadow} from '../examples/descent/meadow.js';

const step={material:'grass',x:0,z:0,yaw:0,vx:0,vz:1.75,force:780,
  impulse:106,elapsed:1,depth:.005,roll:.5};

function field(t,changes){
  const bend=createTrampling();
  t.after(bend.dispose);
  if(changes){
    bend.onLoad({...step,...changes});
    bend.update(1);
  }
  return bend;
}

// Reconstruct the vertex shader's bilinear sample in world coordinates.
function sample({uniforms:{soleChart:{value:chart},soleBend:{value:map}}},x,z){
  const {width:n,data}=map.image;
  const u=(x-chart.x)*chart.z*n-.5,v=(z-chart.y)*chart.z*n-.5;
  if(!chart.w||u<0||v<0||u>=n-1||v>=n-1)return [0,0];
  const i=Math.floor(u),j=Math.floor(v),a=u-i,b=v-j;
  return [0,1].map(c=>{
    const k=2*(i+j*n)+c;
    return (((1-a)*data[k]+a*data[k+2])*(1-b)+((1-a)*data[k+2*n]+a*data[k+2*n+2])*b-128)/127;
  });
}

test('heel, midfoot and toe follow yaw while the bend follows actual motion',t=>{
  for(const [roll,sign] of [[.12,-1],[.88,1]]){
    const grass=field(t,{roll,vx:-2,vz:0});
    const [across,along]=sample(grass,0,.13*sign);
    ok(across<-.6);
    equal(along,0);
    ok(Math.abs(sample(grass,0,-.13*sign)[0])<.2);
  }
  const back=field(t,{vz:-2,yaw:Math.PI/2,roll:.86});
  ok(sample(back,.1,0)[1]<-.6);
  deepEqual(sample(back,.5,0),[0,0]);
  const standing=field(t,{standing:true,vz:0});
  ok(sample(standing,0,-.09)[1]>.6);
  ok(sample(standing,0,.09)[1]>.6);
});

test('load, travel speed and compaction increase lay and recovery time on turf only',t=>{
  const light=field(t,{force:260}),walk=field(t,{}),run=field(t,{vz:4.6});
  const deeper=field(t,{depth:.012}),edge=field(t,{material:'loam',grass:.3});
  const peak=m=>m.stats().peak,life=m=>m.stats().last.duration;
  for(const measure of [peak,life]){
    ok(measure(light)<measure(walk));
    ok(measure(walk)<measure(run));
    ok(measure(walk)<measure(deeper));
  }
  ok(peak(edge)>0&&peak(edge)<peak(walk));
  for(const material of ['sand','rock','snow'])equal(field(t,{material}).stats().active,0);
  let previous=peak(walk);
  for(const time of [1.4,1.8,2.2,2.6,4]){
    walk.update(time);
    ok(peak(walk)<previous);
    previous=peak(walk);
  }
  equal(previous,0);
  equal(walk.stats().active,0);
  const frames=walk.stats().frames;
  walk.update(7);
  equal(walk.stats().frames,frames);
});

test('recentring, frame pacing and foot history remain bounded and world-locked',t=>{
  const a=field(t,{x:-3.2}),b=field(t,{x:-3.2});
  const initial=sample(a,-3.16,0);
  a.onLoad({...step,x:4.8,z:-1.1});
  a.update(1);
  deepEqual(sample(a,-3.16,0),initial);
  deepEqual(sample(a,0,0),[0,0]);
  for(let i=1;i<=60;i++)a.update(1+i/60);
  b.update(2);
  deepEqual(sample(a,-3.16,0),sample(b,-3.16,0));
  for(let i=0;i<200;i++)a.onLoad({...step,elapsed:2});
  a.update(2);
  ok(a.stats().active<=48);
  const version=a.uniforms.soleBend.value.version;
  a.update(2);
  equal(a.uniforms.soleBend.value.version,version);
  a.update(0);
  equal(a.stats().active,0);
});

test('both grass draws reuse the same footprint during zoom without repacking roots',t=>{
  const group=new Group(),sun={x:.6,y:.8,z:0};
  const meadow=createMeadow(group,()=>6,{light:()=>1,stamp(){}},sun);
  const camera=new PerspectiveCamera();
  camera.position.set(6,7.7,0);
  const {trampling}=meadow;
  const [leaves,fringe]=group.children;
  t.after(()=>{
    meadow.dispose();
    for(const mesh of group.children){mesh.geometry.dispose();mesh.material.dispose();}
  });
  equal(leaves.material.uniforms.soleBend,fringe.material.uniforms.soleBend);
  equal(leaves.material.uniforms.soleChart,fringe.material.uniforms.soleChart);
  meadow.update(1.7,camera,false);
  const versions=()=>group.children.map(m=>m.geometry.attributes.foot.data.version);
  const before=versions(),foot=leaves.geometry.attributes.foot;
  const x=foot.getX(0),z=foot.getZ(0);
  trampling.onLoad({...step,x,z});
  trampling.update(1);
  meadow.update(1.7,camera,false);
  deepEqual(versions(),before);
  const bend=sample(trampling,x,z);
  ok(bend[1]>.6);
  meadow.update(1.7,camera,false,{detail:()=>2.4});
  deepEqual(sample(trampling,x,z),bend);
  equal(versions()[1],before[1]);
});
