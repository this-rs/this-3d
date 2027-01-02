import test from 'node:test';
import {equal,ok} from 'node:assert/strict';
import {Vector3} from 'three';
import {createAvatar} from '../examples/descent/avatar.js';
import {createHiker} from '../examples/descent/hiker.js';
import {createWalker,createBodyContact,runSpeed} from '../examples/descent/walk.js';

const flat=()=>1;
const start=()=>({x:0,z:0,yaw:0});
const near=(a,b)=>ok(Math.abs(a-b)<1e-8,a+' vs '+b);
const sprint={forward:1,run:true};

// A probe at elbow height and a finite vertical contact patch isolate
// time of impact, transmitted velocity and the controller's slide response.
function fixture(){
  const member=9,events=[],reactions=[];
  const points=Array.from({length:14},()=>({x:0,y:2.2,z:0}));
  const avatar={points,mesh:{position:{x:0,y:1,z:0}},
    impact:(member,x,y,z)=>reactions.push({member,x,y,z})};
  const other={
    sweep(probes,ox,oy,oz,dx,dy,dz){
      const p=probes[member],gap=p.z+oz+.21;
      if(dz>0||gap+dz>0||(!dz&&gap>=0))return;
      const fraction=gap<=0?0:-gap/dz;
      if(Math.abs(p.y+oy+fraction*dy-2.2)>.12)return;
      return {fraction,member,nx:0,ny:0,nz:1};
    },
    impact(hit,x,y,z){
      events.push({member:hit.member,x,y,z});
      return Math.max(0,-z*2);
    },
  };
  const contact=createBodyContact(avatar,other);
  contact.resolve({elapsed:0});
  return {contact,probe:points[member],events,reactions};
}

test('a contact takes the true spatial step velocity once and leaves the tangent free',()=>{
  const {contact,events,reactions}=fixture(),p=start();
  const move=createWalker((x,z)=>1-.25*z,[],{contact});
  move(p,{...sprint,right:1},.1);
  const pace=runSpeed/Math.SQRT2;
  near(p.z,-.21);
  near(p.x,.1*pace);
  equal(events.length,1);
  near(events[0].x,pace);
  near(events[0].y,.25*pace);
  near(events[0].z,-pace);
  equal(reactions.length,1);
  equal(reactions[0].member,9);
  near(reactions[0].z,pace*2);
  ok(move(p,{forward:-1},.1)&&p.z>-.21);
});

test('a clear vertical gap and an earlier rock hit cannot transfer impulses',()=>{
  for(const high of [false,true]){
    const {contact,probe,events}=fixture(),p=start();
    if(high)probe.y+=.36;
    const obstacles=high?[]:[{x:0,z:-.46,radius:.1}];
    createWalker(flat,obstacles,{contact})(p,sprint,.1);
    near(p.z,high?-runSpeed*.1:-.11);
    equal(events.length,0);
  }
});

test('a planted player can hit with one moving elbow without a spurious impulse on seek',()=>{
  const {contact,probe,events,reactions}=fixture();
  probe.z=-.194;
  contact.resolve({elapsed:.1});
  probe.z=-.224;
  contact.resolve({elapsed:.12});
  equal(events.length,1);
  near(events[0].z,-1.5);
  near(reactions[0].z,3);
  contact.resolve({elapsed:.12});
  probe.z=-.48;
  contact.resolve({elapsed:0},.17);
  equal(events.length,1);
});

test('a forward swing adds to the incoming speed but the solved pose cannot double the impulse',()=>{
  const {contact,probe,events}=fixture();
  probe.z=-.1;
  contact.resolve({elapsed:.05});
  createWalker(flat,[],{contact})(start(),sprint,.1);
  equal(events.length,1);
  near(events[0].z,-runSpeed-2);
  probe.z=-.22;
  contact.resolve({elapsed:.1});
  equal(events.length,1);
});

test('the inertial walker stops at contact even on a delayed frame and can retreat',()=>{
  const {contact,events}=fixture(),p=start();
  p.vz=-runSpeed;
  const move=createWalker(flat,[],{contact,swim:true,inertia:true});
  move(p,sprint,.1);
  near(p.z,-.21);
  near(p.vz,0);
  equal(events.length,1);
  ok(move(p,{forward:-1},.1)&&p.z>-.21);
});

test('a moving explorer brushes the correct sleeve on either side while nearby clear paths stay free',t=>{
  const lighting={height:flat,sun:new Vector3(.748,.36,-.567).normalize(),light:{uniforms:{}}};
  const hiker=createHiker({...lighting,x:0,z:0,yaw:0});
  const avatar=createAvatar(lighting);
  t.after(()=>{avatar.dispose();hiker.dispose();});
  for(const x of [-.5,.5,.72]){
    avatar.reset();
    hiker.body.reset();
    const contact=createBodyContact(avatar,hiker.body);
    const walk=createWalker(flat,[],{contact,swim:true,inertia:true});
    const p={x,z:2,yaw:0,base:1,speed:0,distance:0,elapsed:0,swim:0};
    let response=false,left=0,right=0;
    for(let i=0;i<45;i++){
      const {x,z}=p;
      if(i)walk(p,sprint,1/60);
      const distance=Math.hypot(p.x-x,p.z-z);
      p.distance+=distance;
      p.speed=distance*60;
      p.elapsed=i/60;
      avatar.update(p);
      contact.resolve(p);
      hiker.update(1.7,p.elapsed);
      response||=avatar.acting;
      const recoil=hiker.body.uniforms.recoil.value;
      left=Math.max(left,recoil[2].length());
      right=Math.max(right,recoil[3].length());
    }
    if(x===.72){
      near(p.x,x);
      ok(p.z<-.9);
      equal(response,false);
      equal(left+right,0);
    }else{
      ok(response&&Math.abs(p.x)>Math.abs(x));
      ok(x<0?left>.01&&right===0:right>.01&&left===0);
    }
  }
});
