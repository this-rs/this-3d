import {test} from 'node:test';
import {equal,ok} from 'node:assert/strict';
import * as T from 'three';
import {createDaylight} from '@this-rs/3d/three';
import {createAvatar} from '../examples/descent/avatar.js';
import {createSwimmerPhysics} from '../src/swimmer-physics.js';

function setup(t,height=()=>0){
  const sun=new T.Vector3(.748,.36,-.567).normalize();
  const light=createDaylight({sun}),actor=createAvatar({height,sun,light});
  const {mesh}=actor;
  const joints=mesh.material.uniforms.joints.value;
  const joint=(id,x,y,z)=>new T.Vector3(x,y,z).applyMatrix4(joints[id]).applyMatrix4(mesh.matrixWorld);
  const pose=(state,surfaceAt)=>{
    actor.update({x:0,z:0,base:0,yaw:0,swim:0,speed:0,distance:0,elapsed:0,...state},surfaceAt);
    mesh.updateMatrixWorld();
    ok(joints.every(m=>m.elements.every(Number.isFinite)));
  };
  t.after(()=>{
    let released=0;
    for(const obj of [mesh.geometry,mesh.material])obj.addEventListener('dispose',()=>released++);
    actor.dispose();
    equal(released,2);
    light.dispose();
  });
  return {mesh,joints,joint,pose,actor};
}

test('Nadir shares only the immutable outfit across destinations on the same renderer',()=>{
  const sun=new T.Vector3(.748,.36,-.567).normalize();
  const light=createDaylight({sun}),wardrobe=[];
  const make=()=>createAvatar({height:()=>0,sun,light,wardrobe});
  const a=make(),b=make();
  equal(a.mesh.geometry,b.mesh.geometry);
  ok(a.mesh.material!==b.mesh.material);
  const u=a.mesh.material.uniforms,v=b.mesh.material.uniforms;
  ok(u.joints.value[0]!==v.joints.value[0]);
  ok(u.moisture.value!==v.moisture.value);
  let releases=0;
  b.mesh.geometry.addEventListener('dispose',()=>releases++);
  a.dispose();
  b.update({x:0,z:0,base:0,yaw:0,swim:0,speed:0,distance:0,elapsed:0});
  b.dispose();
  equal(releases,0);
  wardrobe.forEach(g=>g.dispose());
  equal(releases,1);
  light.dispose();
});

test('Nadir explorer binds one indexed outfit and faces the direction of travel',t=>{
  const {mesh,joints,pose}=setup(t);
  const g=mesh.geometry,{position,normal,tint,rig}=g.attributes;
  equal(g.groups.length,0);
  equal(mesh.children.length,0);
  ok(g.index.count>0 && g.index.count<3*10000);
  ok(g.index.array.every(i=>i<position.count));
  for(const a of [position,normal,tint,rig]){
    equal(a.count,position.count);
    ok(a.array.every(Number.isFinite));
  }
  for(let i=0;i<rig.count;i++){
    ok(joints[rig.getX(i)] && joints[rig.getY(i)]);
    ok(rig.getZ(i)>=0 && rig.getZ(i)<=1);
  }
  for(const yaw of [0,.9,-1.7,Math.PI]){
    pose({x:-2,z:5,yaw});
    const forward=new T.Vector3(0,0,1).transformDirection(mesh.matrixWorld);
    ok(forward.distanceTo(new T.Vector3(-Math.sin(yaw),0,-Math.cos(yaw)))<1e-6);
  }
});

test('one continuous weighted skin bends through each knee and elbow',t=>{
  const {mesh,pose}=setup(t);
  pose({close:true});
  ok(mesh.geometry.index.count<3*20000);
  const {position,rig}=mesh.geometry.attributes;
  for(const [bone,other,centre] of [[4,3,.505],[10,9,.505],[7,6,1.11],[13,12,1.11]]){
    let rows=0,spans=false;
    for(let i=0;i<rig.count;i++){
      if(rig.getX(i)!==bone||rig.getY(i)!==other)continue;
      if(Math.abs(position.getY(i)-centre)<.003&&Math.abs(rig.getZ(i)-.5)<.05)rows++;
    }
    for(let i=0;i<mesh.geometry.index.count;i+=3){
      const tri=mesh.geometry.index.array.subarray(i,i+3);
      if(!tri.every(j=>rig.getX(j)===bone&&rig.getY(j)===other))continue;
      if(tri.some(j=>position.getY(j)<centre)&&tri.some(j=>position.getY(j)>=centre)){
        spans=true;
        break;
      }
    }
    ok(rows>=16&&spans);
  }
});

test('open water kit reuses one rig and one cached suit, preserving all contacts on a clothing change',t=>{
  const {mesh,actor,pose}=setup(t);
  const hiking=mesh.geometry,material=mesh.material;
  const state={x:-1.6,z:-38,base:-2,yaw:-.46,dive:1,swim:1,speed:1.55,
    elapsed:3.2,distance:5.1,pitch:-.42,roll:.13};
  pose(state);
  const contacts=structuredClone([...actor.contacts,actor.mouth]);
  pose({...state,wetsuit:true});
  const kit=mesh.geometry;
  ok(kit!==hiking);
  equal(mesh.material,material);
  equal(kit.groups.length,0);
  ok(kit.index.count>0&&kit.index.count<3*10000);
  pose({...state,wetsuit:true,close:true});
  const close=mesh.geometry;
  ok(close.index.count>kit.index.count&&close.index.count<3*20000);
  for(const [i,p] of [...actor.contacts,actor.mouth].entries())
    ok(new T.Vector3().copy(p).distanceTo(contacts[i])<1e-10);
  pose({...state,wetsuit:true});
  equal(mesh.geometry,kit);
  const {position,normal,tint,rig}=kit.attributes;
  ok(kit.index.array.every(i=>i<position.count));
  for(const a of [position,normal,tint,rig]){
    equal(a.count,position.count);
    ok(a.array.every(Number.isFinite));
  }
  for(let i=0;i<rig.count;i++){
    ok(rig.getX(i)>=0&&rig.getX(i)<17&&rig.getY(i)>=0&&rig.getY(i)<17);
    ok(rig.getZ(i)>=0&&rig.getZ(i)<=1);
    const y=position.getY(i);
    // The diving suit has neither a protruding backpack nor a cap brim.
    if(y>1.16&&y<1.46)ok(position.getZ(i)>-.158);
    if(y>1.62)ok(position.getZ(i)<.164);
  }
  for(const [i,p] of [...actor.contacts,actor.mouth].entries())
    ok(new T.Vector3().copy(p).distanceTo(contacts[i])<1e-10);
  let releases=0;
  kit.addEventListener('dispose',()=>releases++);
  pose({});
  equal(mesh.geometry,hiking);
  pose({wetsuit:true});
  equal(mesh.geometry,kit);
  equal(releases,0);
  t.after(()=>equal(releases,1));
});

test('Planted boots hold position during walk and run, swing leg clears the ground',t=>{
  for(const [speed,stride] of [[1.75,1.47],[4.6,2.88]]){
    const {joint,pose}=setup(t);
    const boot=()=>joint(11,.094,0,0);
    pose({speed});
    const start=boot();
    ok(Math.abs(start.y)<.004);
    for(const fraction of [.05,.10,.15,.20]){
      const distance=fraction*stride;
      pose({speed,distance,z:-distance,elapsed:distance/speed});
      ok(boot().distanceTo(start)<.004);
    }
    const distance=.69*stride;
    pose({speed,distance,z:-distance,elapsed:distance/speed});
    ok(boot().y>.10);
  }
});

test('the heel rolls over a stationary forefoot at walking, jogging and running speeds',t=>{
  const {joint,pose,actor}=setup(t);
  for(const speed of [1.75,2.4,3.2,3.8,4.6]){
    actor.reset();
    const stride=T.MathUtils.lerp(1.47,2.88,T.MathUtils.smoothstep(speed,1.8,4.4));
    let anchor,rolled=false,doubleSupport=0,suspended=0;
    for(let i=0;i<120;i++){
      const distance=stride*i/120;
      pose({speed,distance,z:-distance,elapsed:distance/speed});
      const heel=joint(11,.094,0,0),toe=joint(11,.094,0,.175);
      if(i===0)anchor=toe;
      if(distance<.81){
        ok(toe.distanceTo(anchor)<.0001);
        if(heel.y>.06)rolled=true;
      }
      const low=Math.min(heel.y,toe.y);
      const other=Math.min(joint(5,-.094,0,0).y,joint(5,-.094,0,.175).y);
      ok(Math.min(low,other)>-.0001);
      if(Math.max(low,other)<.001)doubleSupport++;
      if(Math.min(low,other)>.01)suspended++;
      const knee=joint(10,.094,.505,0);
      const bend=knee.clone().sub(joint(9,.094,.93,0)).angleTo(joint(11,.094,.08,0).sub(knee));
      ok(bend>.10&&bend<2.3);
    }
    ok(rolled);
    if(speed===1.75)ok(doubleSupport>=8&&suspended===0);
    if(speed===4.6)ok(doubleSupport===0&&suspended>=24);
  }
});

test('the shoulders oppose the hips while the eyes stay steady and the arms swing behind the waist',t=>{
  const {actor,pose,joints,joint}=setup(t);
  for(const [speed,stride] of [[1.75,1.47],[4.6,2.88]]){
    actor.reset();
    let opposing=0,behind=0,forward=0;
    for(let i=0;i<100;i++){
      const distance=stride*i/100;
      pose({speed,distance,elapsed:distance/speed});
      const hip=joint(9,.094,.93,0).z-joint(3,-.094,.93,0).z;
      const shoulders=actor.points[5].z-actor.points[6].z;
      if(hip*shoulders<0)opposing++;
      if(actor.contacts[0].z>.09)behind++;
      if(actor.contacts[0].z<-.41)forward++;
      const view=new T.Vector3(0,0,1).transformDirection(joints[2]);
      ok(Math.abs(view.x)<.06);
    }
    ok(opposing>=80&&opposing<100);
    ok(behind>=8&&forward>=15);
  }
});

test('Shore transition, front crawl and sculling preserve limb lengths and head clearance',t=>{
  const {joint,pose}=setup(t);
  const swimmer=createSwimmerPhysics();
  const head=()=>joint(2,0,1.654,.027),neck=()=>joint(1,0,1.489,.021);
  const hand=()=>joint(8,-.186,.756,0);
  let high=-Infinity,low=Infinity;
  for(let i=0;i<=120;i++){
    const distance=2.39*i/60,elapsed=distance/1.18;
    const state=swimmer.update({floor:-i*.025,elapsed,distance,speed:1.18});
    pose({...state,distance,elapsed,speed:1.18});
    ok(head().y>.02);
    ok(neck().distanceTo(joint(2,0,1.51,0))<1e-6);
    ok(Math.abs(joint(12,.186,1.392,0).distanceTo(joint(13,.186,1.11,0))-.282)<1e-6);
    if(state.swim===1){
      ok(head().z<-.5 && joint(11,.094,.08,0).z>.5);
      high=Math.max(high,hand().y);
      low=Math.min(low,hand().y);
    }
  }
  ok(high>.05 && low<-.34);
  pose({...swimmer.update({floor:-5,elapsed:5}),elapsed:5});
  const idle=hand();
  pose({...swimmer.update({floor:-5,elapsed:5.4}),elapsed:5.4});
  ok(hand().distanceTo(idle)>.05);
  ok(head().y>.1);
});

test('dive attitude, fingertip, foot and breath probes follow the animated skeleton in world space',t=>{
  const {joint,pose,actor}=setup(t);
  const {contacts,mouth}=actor;
  const probes=actor.points.slice();
  const points=[[14,.17,.715,0],[8,-.17,.715,0],[11,.094,.071,.15],[5,-.094,.071,.15],[2,0,1.604,.133],
    [12,.186,1.392,0],[6,-.186,1.392,0],[1,0,1.313,0],[0,0,.93,0],
    [13,.186,1.11,0],[7,-.186,1.11,0],[10,.094,.505,0],[4,-.094,.505,0],[2,0,1.785,.021]];
  equal(probes.length,points.length);
  for(let i=0;i<5;i++)equal(probes[i],i<4?contacts[i]:mouth);
  const state={x:12,z:-52,base:-3.7,swim:1,speed:1.9,dive:1};
  for(const yaw of [0,.9,-1.7,Math.PI]){
    let height=-Infinity;
    for(const pitch of [-.62,0,.62]){
      pose({...state,pitch,yaw});
      ok(mouth.y>height);
      height=mouth.y;
      ok(mouth.y<0);
    }
    for(let i=0;i<60;i++){
      pose({...state,pitch:-.5,roll:.37,yaw,distance:i*2.95/60,elapsed:i/60});
      for(let j=0;j<points.length;j++){
        equal(probes[j],actor.points[j]);
        ok(joint(...points[j]).distanceTo(probes[j])<1e-6);
      }
    }
  }
});

test('the hands break the surface alternately and boots kick three times per side',t=>{
  const {pose,actor}=setup(t);
  const entries=[0,0,0,0];
  const previous=[];
  for(let i=0;i<=180;i++){
    pose({swim:1,speed:1.9,base:-1.42,distance:2.39*i/180,elapsed:2.39*i/(1.9*180)});
    for(let j=0;j<4;j++){
      const {y}=actor.contacts[j];
      if(previous[j]>0&&y<=0)entries[j]++;
      previous[j]=y;
    }
    ok(Math.min(actor.contacts[0].y,actor.contacts[1].y)<0);
  }
  for(let j=0;j<4;j++)equal(entries[j],j<2?1:3);
});

test('a breathing stroke keeps the opposite hand planted while the chest turns, then catches up',t=>{
  const {actor,pose,joints}=setup(t);
  const strokes=[];
  for(let i=0;i<192;i++){
    const distance=i*2.39/96;
    pose({swim:1,speed:1.5,distance,elapsed:distance/1.5,base:-1.42,wetsuit:true});
    const tick=i%96;
    if(tick===64){
      const axis=id=>new T.Vector3(0,1,0).transformDirection(joints[id]);
      const support=actor.contacts[1];
      strokes.push({reach:-support.z,depth:-support.y,palm:support.nz,
        bend:axis(1).x-axis(0).x,air:actor.mouth.y,kick:actor.contacts[2].y});
    }
    if(tick===80)strokes.at(-1).release=-actor.contacts[1].z;
  }
  const [inhale,exhale]=strokes;
  ok(inhale.air>exhale.air+.08&&inhale.bend>exhale.bend+.02);
  ok(inhale.reach>exhale.reach+.06&&inhale.depth<exhale.depth-.06);
  ok(inhale.palm<exhale.palm-.07);
  ok(Math.abs(inhale.kick-exhale.kick)>.012);
  ok(Math.abs(inhale.release-exhale.release)<.035);
});

test('riding a crest during crawl does not trigger a dive exit in mid-recovery',t=>{
  const {actor,pose}=setup(t);
  // The heave solver can signal ascent even at zero submersion.
  // Replay the same upward velocity with and without that signal.
  function sweep(emerge){
    actor.reset();
    const hands=[];
    for(let i=0;i<80;i++){
      const distance=i*2.39/96;
      pose({swim:1,speed:1.5,distance,elapsed:distance/1.5,base:-1.45,
        pitch:-.09,roll:-.17,velocity:.23,emerge:i>=47?emerge:0});
      if(i>=61)hands.push(new T.Vector3().copy(actor.contacts[0]));
    }
    return hands;
  }
  const steady=sweep(0),crest=sweep(.36);
  for(let i=0;i<steady.length;i++){
    ok(steady[i].distanceTo(crest[i])<.005);
    ok(crest[i].y>0);
  }
});

test('a bow wave lifts the breathing mouth at its world position, with bounded neck motion',t=>{
  const {actor,pose,joints}=setup(t);
  const state={swim:1,speed:1.9,base:-1.47,pitch:-.054,roll:-.11,yaw:1.04,x:13,z:-21};
  function breath(start){
    actor.reset();
    let sample;
    for(let i=0;i<=52;i++){
      const elapsed=i/60;
      pose({...state,distance:elapsed*state.speed,elapsed},(x,z)=>{
        sample={x,z};
        return i>=start?.18:-.25;
      });
    }
    return {mouth:{...actor.mouth},sample,head:new T.Quaternion().setFromRotationMatrix(joints[2])};
  }
  const dry=breath(Infinity),ripple=breath(52),crest=breath(34);
  ok(Math.hypot(crest.sample.x-dry.mouth.x,crest.sample.z-dry.mouth.z)<1e-6);
  ok(crest.mouth.y>dry.mouth.y+.012);
  ok(crest.head.angleTo(dry.head)<T.MathUtils.degToRad(10));
  ok(ripple.head.angleTo(dry.head)<T.MathUtils.degToRad(2));
});

test('diving vertically in place keeps the hands and feet moving',t=>{
  const {pose,actor}=setup(t);
  const run=i=>pose({elapsed:i/60,speed:0,distance:0,swim:1,base:-3.2,dive:1,velocity:-1.3,wetsuit:true});
  run(0);
  const before=actor.contacts.map(p=>new T.Vector3().copy(p));
  for(let i=1;i<=29;i++)run(i);
  for(let i=0;i<4;i++)ok(before[i].distanceTo(actor.contacts[i])>.035);
});

test('surfacing after a long vertical dive does not rewind the kick or fold hands across the chest',t=>{
  const {pose,actor}=setup(t);
  const last=actor.contacts.map(()=>new T.Vector3());
  for(let i=0;i<=1260;i++){
    const elapsed=i/60,dive=T.MathUtils.clamp((20.4-elapsed)*2.5,0,1);
    pose({elapsed,swim:1,base:-1.42-.6*dive,dive,velocity:1.2*dive,emerge:4*dive*(1-dive)});
    const {contacts}=actor;
    ok(contacts[0].x<-.02&&contacts[1].x>.02);
    for(let j=0;j<4;j++){
      if(i>1200)ok(last[j].distanceTo(contacts[j])<.11);
      last[j].copy(contacts[j]);
    }
  }
});

test('wading transfers load onto a planted foot while arms balance clear of the trunk',t=>{
  const {joint,pose,actor}=setup(t);
  const speed=.83;
  pose({speed,depth:.93,support:.52});
  const start=joint(11,.094,0,0);
  for(let i=1;i<=27;i++){
    const elapsed=i/60,distance=elapsed*speed;
    pose({speed,depth:.93,support:.52,elapsed,distance,z:-distance});
    ok(joint(11,.094,0,0).distanceTo(start)<.006);
    ok(actor.contacts[0].x<-.24&&actor.contacts[1].x>.24);
  }
});

test('glide, catch and recovery preserve hand clearance and limit shoulder and wrist twist',t=>{
  const {joints,pose,actor}=setup(t);
  const axis=id=>new T.Vector3(0,-1,0).transformDirection(joints[id]);
  const orientation=id=>new T.Quaternion().setFromRotationMatrix(joints[id]);
  for(const dive of [0,.5,1]){
    actor.reset();
    const speed=1.8;
    for(let i=0;i<360;i++){
      const elapsed=i/60;
      pose({swim:1,dive,speed,distance:speed*elapsed,elapsed,base:-1.42-dive});
      const [a,b]=actor.contacts;
      ok(new T.Vector3().copy(a).distanceTo(b)>.11);
      for(const upper of [6,12]){
        ok(orientation(1).angleTo(orientation(upper))<T.MathUtils.degToRad(171));
        ok(axis(upper+1).angleTo(axis(upper+2))<T.MathUtils.degToRad(27));
      }
    }
  }
});

test('crawl turns the palm from down to aft and breathes toward the raised shoulder',t=>{
  const {joints,actor,pose}=setup(t);
  const speed=1.9;
  for(let i=0;i<=72;i++){
    const distance=i*2.39/96;
    pose({swim:1,speed,distance,elapsed:distance/speed,base:-1.42});
    const normal=new T.Vector3(-1,0,0).transformDirection(joints[14]);
    const view=new T.Vector3(0,0,1).transformDirection(joints[2]);
    if(i===0)ok(normal.y<-.7&&view.y<-.5);
    if(i===24)ok(normal.z<-.8);
    if(i===72){
      ok(actor.points[5].y>actor.points[6].y);
      ok(view.x>.7&&view.y>-.2);
    }
  }
});

test('walking elbows flex through the swing and settle instead of snapping at a stop',t=>{
  const {joints,actor,pose}=setup(t);
  const axis=id=>new T.Vector3(0,-1,0).transformDirection(joints[id]);
  let low=Infinity,high=-Infinity;
  for(let i=0;i<=60;i++){
    pose({elapsed:i/60,distance:i*1.47/60,speed:1.47});
    const bend=axis(12).angleTo(axis(13));
    low=Math.min(low,bend);
    high=Math.max(high,bend);
  }
  ok(high-low>.25);
  const before=new T.Vector3().copy(actor.contacts[0]);
  pose({elapsed:61/60,distance:1.47,speed:0});
  ok(before.distanceTo(actor.contacts[0])<.08);
  for(let i=62;i<=110;i++)pose({elapsed:i/60,distance:1.47,speed:0});
  ok(before.distanceTo(actor.contacts[0])>.15);
});

test('pressing dive mid-push cannot skip the rotation from treading to horizontal',t=>{
  const {actor,pose}=setup(t);
  const last=actor.points.map(()=>new T.Vector3());
  for(let i=0;i<60;i++){
    const elapsed=i/60;
    pose({swim:1,speed:i?1.9:0,distance:1.9*elapsed,base:-1.42,elapsed,thrust:i>=20?1:0});
    for(let k=0;k<last.length;k++){
      if(i)ok(last[k].distanceTo(actor.points[k])<.12);
      last[k].copy(actor.points[k]);
    }
  }
  ok(actor.contacts[2].z>.7&&actor.contacts[3].z>.7);
});

test('the reach travels from the chest through connected thoracic and lumbar pivots to the pelvis',t=>{
  const {mesh,joint,joints,pose}=setup(t);
  const rotations=mesh.material.uniforms.rotations.value;
  equal(joints.length,17);
  equal(rotations.length,joints.length);
  const links=[[0,.93],[15,1.025],[16,1.158],[1,1.274]];
  const angles=links.map(()=>[]);
  for(let i=0;i<96;i++){
    const distance=i*2.95/96,speed=1.55;
    pose({swim:1,dive:1,wetsuit:true,base:-3,distance,speed,elapsed:distance/speed,velocity:.42});
    for(let k=0;k<links.length;k++){
      const [id,y]=links[k];
      const axis=new T.Vector3(0,1,0).transformDirection(joints[id]);
      angles[k].push(Math.atan2(axis.z,axis.y));
      if(!k)continue;
      const [parent,base]=links[k-1],pivot=joint(id,0,y,0);
      ok(pivot.distanceTo(joint(parent,0,y,0))<1e-8);
      ok(Math.abs(pivot.distanceTo(joint(parent,0,base,0))-(y-base))<1e-8);
      ok(rotations[parent].angleTo(rotations[id])<.16);
    }
  }
  let peak=-1;
  for(const series of angles.reverse()){
    const high=Math.max(...series),swing=high-Math.min(...series);
    ok(swing>.06&&swing<.24);
    const frame=series.indexOf(high);
    ok(frame>peak);
    peak=frame;
  }
});

test('the torso uncoils on ascent and braces on the bank, using the existing fluid contacts',t=>{
  const {actor,mesh,joints,pose}=setup(t);
  function bend(state){
    actor.reset();
    pose({...state,wetsuit:true});
    const incline=id=>{
      const v=new T.Vector3(0,1,0).transformDirection(joints[id]);
      return Math.atan2(v.z,v.y);
    };
    return incline(0)-incline(1);
  }
  const deep={swim:1,dive:1,speed:1.55,base:-2};
  ok(bend({...deep,velocity:1})>bend({...deep,velocity:-1})+.08);
  const bank={depth:.91,speed:.83};
  ok(bend({...bank,support:.5})>bend({...bank,support:1})+.03);
  equal(actor.points.length,14);
  const layers=new Float32Array(14*3);
  layers.set([.3,.6,.9],7*3);
  actor.applyFilm(layers);
  const wet=mesh.material.uniforms.moisture.value;
  equal(wet.length,17*3);
  for(let c=0;c<3;c++){
    ok(wet[c]<wet[45+c]&&wet[45+c]<wet[48+c]&&wet[48+c]<wet[3+c]);
  }
  actor.reset();
  ok(wet.every(value=>value===0));
});

test('both swim LODs have one closed, continuously weighted body from toes to crown',t=>{
  const {pose,mesh,joints}=setup(t);
  for(const close of [false,true]){
    pose({wetsuit:true,close,swim:1,speed:1.55,distance:1.3,elapsed:2,roll:.13,pitch:-.11});
    const {index,attributes:{panel,position,rig}}=mesh.geometry;
    const count=panel.array.findIndex(x=>x===0),edges=new Map();
    const seen=new Set(),adjacent=Array.from({length:count},()=>[]);
    for(let i=0;i<index.count;i+=3){
      const ids=index.array.subarray(i,i+3);
      if(ids[0]>=count)continue; // separate eyecups and straps
      for(let j=0;j<3;j++){
        const a=ids[j],b=ids[(j+1)%3];
        ok(a<count&&b<count&&a!==b);
        const key=Math.min(a,b)*count+Math.max(a,b);
        edges.set(key,(edges.get(key)??0)+1);
        adjacent[a].push(b);
      }
    }
    for(const n of edges.values())equal(n,2);
    const todo=[0];
    while(todo.length){
      const id=todo.pop();
      if(seen.has(id))continue;
      seen.add(id);
      todo.push(...adjacent[id]);
    }
    equal(seen.size,count);
    const rotations=mesh.material.uniforms.rotations.value;
    for(let i=0;i<rotations.length;i++){
      const expected=new T.Quaternion().setFromRotationMatrix(joints[i]);
      ok(expected.angleTo(rotations[i])<1e-6);
    }
    const used=new Set();
    for(let i=0;i<count;i++){
      ok(panel.getX(i)>=1&&panel.getX(i)<=2);
      ok(position.getY(i)>=0&&position.getY(i)<1.8);
      if(rig.getZ(i)<1)used.add(rig.getX(i));
      if(rig.getZ(i)>0)used.add(rig.getY(i));
    }
    equal(used.size,17);
  }
});

test('world impulses deflect the struck hand locally and settle after contact',t=>{
  const rest=setup(t),hit=setup(t);
  for(const yaw of [0,.9]){
    for(const rig of [rest,hit]){
      rig.actor.reset();
      rig.pose({yaw});
    }
    const offset=i=>hit.actor.points[i].z-rest.actor.points[i].z;
    hit.actor.impact(0,0,0,3);
    equal(hit.actor.acting,true);
    for(const rig of [rest,hit])rig.pose({yaw,elapsed:.06});
    ok(offset(0)>.03&&offset(0)<.1);
    ok(offset(9)>0&&offset(9)<offset(0));
    ok(Math.abs(offset(7))<.003&&Math.abs(offset(1))<.003);
    for(const rig of [rest,hit])rig.pose({yaw,elapsed:.82});
    equal(hit.actor.acting,false);
    equal(offset(0),0);
    hit.actor.impact(0,0,0,6);
    hit.actor.reset();
    equal(hit.actor.acting,false);
  }
});

test('the shoulder blade slides relative to the rolling chest during a crawl',t=>{
  const {pose,joints}=setup(t);
  const reach=[],kick=[];
  for(let i=0;i<96;i++){
    const distance=i*2.39/96;
    pose({swim:1,speed:1.5,distance,elapsed:distance/1.5,base:-1.42});
    const shoulder=new T.Vector3(.186,1.392,0).applyMatrix4(joints[12])
      .applyMatrix4(joints[1].clone().invert());
    reach.push(shoulder.y-1.392);
    ok(Math.abs(shoulder.x-.186)<.025&&Math.abs(shoulder.z)<.05);
    const along=id=>new T.Vector3(0,-1,0).transformDirection(joints[id]);
    kick.push({hip:along(9).y,knee:along(9).angleTo(along(10))});
  }
  ok(reach[0]-reach[48]>.055);
  // The knee is more flexed on the downbeat than on the upstroke.
  let delayed=0;
  for(let i=0;i<48;i++){
    if(kick[(i+1)%96].hip>kick[i].hip)continue;
    if(kick[i].knee>kick[i+16].knee)delayed++;
  }
  ok(delayed>16);
});
