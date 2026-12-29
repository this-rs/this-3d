import {test} from 'node:test';
import {equal,ok} from 'node:assert/strict';
import {Group,Vector3} from 'three';
import {createHairMotion,guideFreedom} from '../presentation/people-hair-motion.js';

test('a stationary skull has no time-driven motion; relative air speed acts in the head frame',()=>{
  const head=new Group(),motion=createHairMotion();
  head.rotation.y=Math.PI/2;
  head.updateMatrixWorld();
  for(let i=0;i<60;i++)motion.update(head,i/60);
  for(const vector of [motion.bend,motion.swing,motion.twist])equal(vector.length(),0);
  const avatar={mesh:head,inPlaceSpeed:5,wind:new Vector3(5,0,0)};
  motion.update(head,5,avatar);
  ok(motion.swing.length()<1e-10);
  avatar.wind.setScalar(0);
  motion.update(head,1,avatar);
  ok(motion.swing.z<-.04&&Math.abs(motion.swing.x)<1e-10);
  const held=motion.swing.clone();
  motion.update(head,1,avatar);
  ok(motion.swing.equals(held));
  motion.update(head,20,avatar);
  ok(motion.swing.equals(held));
  motion.update(head,21);
  equal(motion.swing.length(),0);
});

test('running in place matches world travel, with the same braking impulse at 30 through 144 Hz',()=>{
  for(const fps of [30,60,144]){
    const ground=new Group(),stationary=new Group(),real=createHairMotion(),studio=createHairMotion();
    const avatar={inPlaceSpeed:0};
    for(let i=0;i<=2*fps;i++){
      const time=i/fps;
      ground.position.z=Math.min(1,time)*5.5;
      ground.updateMatrixWorld();
      avatar.inPlaceSpeed=i>0&&i<=fps?5.5:0;
      real.update(ground,time);
      studio.update(stationary,time,avatar);
      ok(real.swing.distanceTo(studio.swing)<1e-8);
      if(i===fps)ok(Math.abs(studio.swing.z+.052)<.001);
      if(i===Math.round(1.2*fps))ok(studio.swing.z>.01);
    }
    ok(real.swing.length()<.001);
  }
});

test('pure yaw produces opposite lag on the temples and no spurious centre translation',()=>{
  const head=new Group(),motion=createHairMotion();
  for(let i=0;i<=12;i++){
    head.rotation.y=i*.05;
    head.updateMatrixWorld();
    motion.update(head,i/60);
  }
  equal(motion.swing.length(),0);
  const a=motion.twist.clone().cross(new Vector3(.075,0,0));
  const b=motion.twist.clone().cross(new Vector3(-.075,0,0));
  ok(a.z>.001&&b.z<-.001);
  head.rotation.y+=Math.PI;
  head.updateMatrixWorld();
  motion.update(head,13/60);
  equal(motion.twist.length(),0);
});

test('a folded guide retains its arc length and short roots release less than long tips',()=>{
  const points=new Uint16Array(3*5*4);
  for(let i=0;i<5;i++){
    points[4*i]=i*100;
    points[20+4*i]=i*700;
    points[40+4*i]=(i%2)*1200;
  }
  const weights=guideFreedom(points,5,3,6.5535);
  equal(weights[0],0);
  ok(weights[1]>0&&weights[1]<weights[2]);
  equal(weights[2],255);
});
