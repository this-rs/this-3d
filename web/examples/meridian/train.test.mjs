import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createTrain,trainLayout} from './train.js';
import {balance} from './balance.js';
import {MeshStandardMaterial,Vector3} from 'three';

const steel = new MeshStandardMaterial();
const materials={brass:steel,gold:steel,copper:steel,steel,blue:steel,spring:steel,ruby:new MeshStandardMaterial(),dark:steel};
const {group,setPose,wheels:moving}=createTrain(materials);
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
    assert.equal(w.points.length,(w.teeth===19?12:10)*w.teeth);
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

test('the 19-tooth pinion transmits the solver angle across gear reversals',()=>{
  setPose(0,-1);
  const start = wheels.map(w=>w.mesh.rotation.z);
  setPose(tau/19,1);
  for(const [i,w] of wheels.entries()){
    const advance=(w.mesh.rotation.z-start[i])*w.teeth/tau;
    assert.ok(Math.abs(advance-(i%2 ? 1 : -1))<1e-12);
  }
  for(const angle of [0,.001,4.125,120,1e8+1/3,0,-.8]){
    setPose(angle,1);
    for(let i=1;i<wheels.length;i++){
      const a=wheels[i-1], b=wheels[i], angle=Math.atan2(b.y-a.y,b.x-a.x);
      const phase=((angle-a.mesh.rotation.z)*a.teeth+(angle+Math.PI-b.mesh.rotation.z)*b.teeth)/tau;
      assert.ok(Math.abs(phase-Math.floor(phase)-.5)<1e-10);
    }
  }
});

// Extract one edge per extruded wall, at the widest shoulder. Check that
// inset bevels stay inside this outline, especially at narrow pallet tips.
function profile(mesh,lower,upper,inner=0){
  const {index,attributes:{position}}=mesh.geometry;
  const edges=[];
  for(let i=0;i<index.count;i+=3){
    const tri=[0,1,2].map(j=>new Vector3().fromBufferAttribute(position,index.getX(i+j)));
    const edge=tri.filter(v=>Math.abs(v.z-lower)<1e-5);
    if(edge.length===2 && tri.some(v=>Math.abs(v.z-upper)<1e-5)
      && Math.hypot(edge[0].x,edge[0].y)>inner)edges.push(edge);
  }
  assert.ok(edges.length);
  for(let j=0;j<position.count;j++){
    const p=new Vector3().fromBufferAttribute(position,j);
    let inside=false;
    for(const [a,b] of edges){
      if(distance2(a,b,p)<1e-12){inside=true;break;}
      if((a.y>p.y)!==(b.y>p.y)&&p.x<a.x+(b.x-a.x)*(p.y-a.y)/(b.y-a.y))inside=!inside;
    }
    assert.ok(inside,'bevel outside the wall profile');
  }
  return edges;
}

function distance2(a,b,p){
  const x=b.x-a.x,y=b.y-a.y,u=p.x-a.x,v=p.y-a.y;
  const t=Math.max(0,Math.min(1,(x*u+y*v)/(x*x+y*y)));
  return (u-t*x)**2+(v-t*y)**2;
}

const side=(a,b,p)=>(b.x-a.x)*(p.y-a.y)-(b.y-a.y)*(p.x-a.x);
function clearance(stone,teeth){
  let d2=Infinity;
  for(const [a,b] of stone)for(const [c,d] of teeth){
    if(side(a,b,c)*side(a,b,d)<0&&side(c,d,a)*side(c,d,b)<0)return 0;
    d2=Math.min(d2,distance2(a,b,c),distance2(a,b,d),distance2(c,d,a),distance2(c,d,b));
  }
  return Math.sqrt(d2);
}

test('the escape teeth clear both pallets through the lift and return',()=>{
  const [star,anchor]=moving.slice(5);
  const pinion=wheels[4].mesh;
  assert.ok(star.position.equals(pinion.position));
  setPose(0,-1);
  const offset=star.rotation.z-pinion.rotation.z;
  const start=anchor.rotation.z;
  setPose(tau/30,1);
  const sweep=anchor.rotation.z-start;
  const teeth=profile(star,-.71,-.46,1.5); // Exclude spoke openings.
  const stones=profile(anchor.children.find(mesh=>mesh.material===materials.ruby),-.74,-.355);
  const radius=edges=>Math.max(...edges.flat().map(v=>Math.hypot(v.x,v.y)));
  const steps=512;
  // Sum the arc lengths to the nearest sample to bound changes in the
  // distance between the two profiles, including between sampled poses.
  const margin=(radius(teeth)*tau/30+radius(stones)*Math.abs(sweep))/(2*steps);
  function gaps(beat){
    const lever=1-2*Math.abs(beat%2-1);
    setPose(beat*tau/30,lever);
    assert.ok(Math.abs(star.rotation.z-pinion.rotation.z-offset)<1e-10);
    const inverse=star.quaternion.clone().invert();
    return [false,true].map(positive=>{
      const edges=stones.filter(([p])=>(p.y>0)===positive).map(edge=>edge.map(p=>
        p.clone().applyQuaternion(anchor.quaternion).add(anchor.position)
          .sub(star.position).applyQuaternion(inverse)));
      return clearance(edges,teeth);
    });
  }
  for(let beat=0;beat<=30;beat++){
    const g=gaps(beat);
    assert.ok(g[beat%2]>margin && g[beat%2]<.003 && g[1-beat%2]>.1);
  }
  // The repeated profile covers the two directions in one full pitch.
  for(let i=0;i<=2*steps;i++){
    const g=Math.min(...gaps(i/steps));
    assert.ok(g>margin && g+margin<.011,`pallet gap ${g} mm at sample ${i}`);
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
      setPose(j*tau/(19*steps),-1);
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
  const {group,setAngle}=balance(materials);
  const [wheel,ribbon]=group.children;
  const vertices=ribbon.geometry.attributes.position;
  const inner=new Vector3().fromBufferAttribute(vertices,0);
  const outer=new Vector3().fromBufferAttribute(vertices,vertices.count-1);
  const axis=new Vector3(0,0,1);
  const v=new Vector3();
  for(let i=0;i<=48;i++){
    const angle=1.28*Math.sin(tau*i/48);
    setAngle(angle);
    assert.ok(Math.abs(wheel.rotation.z-angle)<1e-10);
    assert.ok(v.fromBufferAttribute(vertices,0).distanceTo(inner.clone().applyAxisAngle(axis,angle))<1e-6);
    assert.ok(v.fromBufferAttribute(vertices,vertices.count-1).distanceTo(outer)<1e-6);
    for(let j=0;j<vertices.count;j+=4){
      const radius=Math.hypot(vertices.getX(j),vertices.getY(j));
      assert.ok(radius>.60 && radius<4.7);
    }
  }
});
