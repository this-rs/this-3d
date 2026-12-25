import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createTrain,trainLayout} from './train.js';
import {balance} from './balance.js';
import {MeshStandardMaterial,Vector3} from 'three';

const steel = new MeshStandardMaterial();
const {group,setTime} = createTrain({brass:steel,gold:steel,copper:steel,steel});
const tau = 2*Math.PI;
const wheels = trainLayout.map(({x,y,teeth},i)=>{
  const mesh = group.children[i], p = mesh.geometry.attributes.position;
  // Measure the largest cross section of each actual extrusion, at the
  // shoulder between the vertical tooth face and the inward chamfer.
  const contour = new Map(), pitch = teeth*.1;
  for(let j=0;j<p.count;j++){
    const u=p.getX(j), v=p.getY(j);
    if(Math.abs(p.getZ(j)+.89)<1e-5 && Math.hypot(u,v)>pitch-.5){
      contour.set(Math.atan2(v,u),{x:u,y:v});
    }
  }
  const points = [...contour].sort(([a],[b])=>a-b).map(([,point])=>point);
  const outer = Math.max(...points.map(p=>Math.hypot(p.x,p.y)));
  return {x,y,teeth,pitch,outer,mesh,points};
});

test('all pivots and complete tooth envelopes fit the case',()=>{
  for(const [i,w] of wheels.entries()){
    assert.equal(w.points.length,10*w.teeth);
    assert.ok(Math.abs(w.outer-w.pitch-.2)<1e-5);
    assert.equal(w.mesh.position.x,w.x);
    assert.equal(w.mesh.position.y,w.y);
    assert.ok(Math.hypot(w.x,w.y)+w.outer<17.7);
    assert.ok(Math.hypot(w.x,w.y)-w.outer>2.1);
    assert.ok(Math.hypot(w.x+7,w.y+6.5)-w.outer>6.6);
    for(const other of wheels.slice(i+2)){
      assert.ok(Math.hypot(w.x-other.x,w.y-other.y)>w.outer+other.outer);
    }
  }
});

test('absolute time preserves tooth phase through reversals and long seeks',()=>{
  setTime(0);
  const start = wheels.map(w=>w.mesh.rotation.z);
  setTime(.25);
  for(const [i,w] of wheels.entries()){
    const advance=(w.mesh.rotation.z-start[i])*w.teeth/tau;
    assert.ok(Math.abs(advance-(i%2 ? 1 : -1))<1e-12);
  }
  for(const t of [0,.001,4.125,120,1e8+1/3,0,-.8]){
    setTime(t);
    for(let i=1;i<wheels.length;i++){
      const a=wheels[i-1], b=wheels[i], angle=Math.atan2(b.y-a.y,b.x-a.x);
      const phase=((angle-a.mesh.rotation.z)*a.teeth+(angle+Math.PI-b.mesh.rotation.z)*b.teeth)/tau;
      assert.ok(Math.abs(phase-Math.floor(phase)-.5)<1e-10);
    }
  }
});

// The polar contours are star-shaped. Test the triangle fan from each
// centre, keeping only sectors near the contact plane. The filled fans
// conservatively include the spoke openings.
function sectors(w,axis,x,keep){
  const angle=w.mesh.rotation.z-axis, c=Math.cos(angle), s=Math.sin(angle);
  const vertices=w.points.map(p=>({x:x+c*p.x-s*p.y,y:s*p.x+c*p.y}));
  const centre={x,y:0}, triangles=[];
  for(let i=0;i<vertices.length;i++){
    const p=vertices[i], q=vertices[(i+1)%vertices.length];
    if(keep(p.x)||keep(q.x))triangles.push([centre,p,q]);
  }
  return triangles;
}

// A separating axis of two triangles is normal to an edge of either one.
function separates(triangle,other,gap){
  for(let i=0;i<3;i++){
    const p=triangle[i], q=triangle[(i+1)%3];
    const x=q.x-p.x,y=q.y-p.y, bound=-gap*Math.sqrt(x*x+y*y);
    if(other.every(v=>x*(v.y-p.y)-y*(v.x-p.x)<bound))return true;
  }
  return false;
}

test('all adjacent gears clear each other throughout one tooth period',()=>{
  // The maximum relative travel to the nearest sample is bounded by the
  // sum of the two outer arcs over half a step. Require at least that much
  // separation at each sample to cover the continuous motion between them.
  const steps=256;
  for(let i=1;i<wheels.length;i++){
    const a=wheels[i-1],b=wheels[i],axis=Math.atan2(b.y-a.y,b.x-a.x);
    const d=Math.hypot(b.x-a.x,b.y-a.y);
    assert.ok(Math.abs(d-a.pitch-b.pitch)<1e-12);
    const gap=Math.PI*(a.outer/a.teeth+b.outer/b.teeth)/steps;
    for(let j=0;j<steps;j++){
      setTime(j/(4*steps));
      const first=sectors(a,axis,0,x=>x>=d-b.outer-gap);
      const second=sectors(b,axis,d,x=>x<=a.outer+gap);
      assert.ok(first.length && second.length);
      for(const u of first)for(const v of second){
        if(!separates(u,v,gap)&&!separates(v,u,gap)){
          assert.fail(`clearance not established for pair ${i} at step ${j}`);
        }
      }
    }
  }
});

test('the hairspring stays fixed at the stud and follows the balance at its centre',()=>{
  const {group,setTime}=balance({brass:steel,gold:steel,copper:steel,steel,blue:steel,spring:steel});
  const [wheel,ribbon]=group.children;
  const vertices=ribbon.geometry.attributes.position;
  const inner=new Vector3().fromBufferAttribute(vertices,0);
  const outer=new Vector3().fromBufferAttribute(vertices,vertices.count-1);
  const axis=new Vector3(0,0,1);
  const v=new Vector3();
  for(let i=0;i<=48;i++){
    const t=i/120;
    setTime(t);
    const angle=1.28*Math.sin(tau*2.5*t);
    assert.ok(Math.abs(wheel.rotation.z-angle)<1e-10);
    assert.ok(v.fromBufferAttribute(vertices,0).distanceTo(inner.clone().applyAxisAngle(axis,angle))<1e-6);
    assert.ok(v.fromBufferAttribute(vertices,vertices.count-1).distanceTo(outer)<1e-6);
    for(let j=0;j<vertices.count;j+=4){
      const radius=Math.hypot(vertices.getX(j),vertices.getY(j));
      assert.ok(radius>.60 && radius<4.7);
    }
  }
});
