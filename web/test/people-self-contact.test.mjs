import {test} from 'node:test';
import {ok,equal,deepEqual} from 'node:assert/strict';
import {BufferAttribute,BufferGeometry,Triangle,Vector3} from 'three';
import {selfContact} from '../presentation/people-self-contact.js';

function setup(vertices,indices){
  const g=new BufferGeometry(),pos=new Float32Array(vertices);
  g.setAttribute('position',new BufferAttribute(pos.slice(),3));
  if(indices)g.setIndex(indices);
  const c=selfContact(g),data=new Float32Array(pos.length),raw=data.slice();
  return {pos,data,raw,solve:()=>c.solve(pos,data,raw),report:c.report};
}

const panel=[0,0,0,.2,0,0,0,.2,0];
const patch=[.06,.06,.02,.1,.06,.04,.06,.1,.04];
const cloth=()=>setup([...panel,...patch],[0,1,2,3,4,5]);
const near=(x,y)=>ok(Math.abs(x-y)<1e-7,x+' ≠ '+y);

test('interior collision uses skin-corrected positions and distributes a barycentric reaction',()=>{
  const {pos,data,raw,solve,report}=cloth();
  pos[11]=.0016;
  deepEqual(solve().before,0);
  data[11]=-.001;
  const input=pos.slice(),seed=data.slice();
  equal(solve(),report);
  equal(report.before,1);equal(report.after,0);equal(report.vertices,4);
  near(report.maxBeforeM,report.gapM-.0006);
  near(data[2]+data[5]+data[8]+data[11]-seed[11],0);
  near(data[2]*.75,data[5]);near(data[5],data[8]);
  ok(data[11]>seed[11]);
  deepEqual(pos,input);deepEqual(raw,new Float32Array(18));
  const result=data.slice();
  equal(solve().before,0);deepEqual(data,result);
  data.set(seed);solve();deepEqual(data,result);
});

test('one-ring neighbours and material seams do not repel their own sheet',()=>{
  // The second triangle shares two UV-split points with the first one.
  const fold=setup([...panel,0,0,0,.2,0,0,.1,.05,.01]);
  fold.pos[17]=.0002;
  equal(fold.solve().before,0);
  ok(fold.data.every(x=>x===0));
  const alias=setup([...panel,...patch,...patch.slice(0,3)],[0,1,2,3,4,5]);
  alias.pos[11]=alias.pos[20]=.00025;
  equal(alias.solve().before,1);
  deepEqual(alias.data.slice(9,12),alias.data.slice(18,21));
  ok(alias.data[11]>0);
});

test('no displacement enters the skin, even with conflicting normals at a seam',()=>{
  const {pos,raw,data,solve}=setup([...panel,...patch,...patch.slice(0,3)],[0,1,2,3,4,5]);
  pos[11]=pos[20]=.0002;
  raw[20]=-.002;
  let m=solve();
  equal(m.after,0);
  near(data[11],0);near(data[20],0);
  ok(data[2]<0 && data[5]<0 && data[8]<0);
  data.fill(0);
  raw[2]=raw[5]=raw[8]=.002;
  m=solve();
  equal(m.before,1);equal(m.after,1);
  near(m.maxBeforeM,m.maxAfterM);
  ok(data.every(x=>x===0));
});

test('edge and vertex contacts, coplanar ties and collapsed faces remain finite',()=>{
  for(const [a,b,z] of [[.06,-.0002,.0002],[-.0004,-.0001,.0003],[.08,.08,0]]){
    const {pos,data,solve}=cloth();
    pos.set([a,b,z],9);
    const r=solve();
    ok(r.before>0 && r.after===0);
    ok(data.every(Number.isFinite));
    ok(data[11]>0);
    for(let i=0;i<pos.length;i+=3)ok(Math.hypot(data[i],data[i+1],data[i+2])<=.001801);
  }
  const bad=cloth();
  bad.pos.fill(0,0,9);
  ok(bad.solve().after===0);
  ok(bad.data.every(Number.isFinite));
});

test('a second broad-phase measurement includes contacts introduced during separation',()=>{
  // A free vertex starts near the lower face and just clear of the upper.
  // Pushing it up can introduce a new contact on the other side.
  const {pos,raw,data,solve}=setup([...panel,...panel.map((x,i)=>i%3===2?.0019:x),...patch],[0,1,2,3,4,5,6,7,8]);
  pos[20]=.0001;
  raw[2]=raw[5]=raw[8]=.001;
  const report=solve();
  const v=i=>new Vector3().fromArray(pos,3*i).add(new Vector3().fromArray(data,3*i));
  let after=0,max=0;
  for(let i=0;i<9;i++){
    const p=v(i);
    for(let j=0;j<9;j+=3){
      if(i>=j&&i<j+3)continue;
      const t=new Triangle(v(j),v(j+1),v(j+2));
      const d=t.closestPointToPoint(p,new Vector3()).distanceTo(p);
      if(d<report.gapM){after++;max=Math.max(max,report.gapM-d);}
    }
  }
  equal(report.after,after);
  near(max,report.maxAfterM);
});

test('sparse panels use a broad phase and refit across negative coordinates',()=>{
  const vertices=[];
  for(let i=0;i<2000;i++){
    const x=(i%50)*.1-2.5,y=Math.floor(i/50)*.1-2;
    vertices.push(x,y,0,x+.02,y,0,x,y+.02,0);
  }
  const {solve,pos,data}=setup(vertices);
  equal(solve().before,0);
  pos.set([-2.495,-1.995,.0005,-2.475,-1.995,.03,-2.495,-1.975,.03],pos.length-9);
  const r=solve();
  ok(r.before>=1 && r.tests<100);
  ok(data.some(v=>v!==0));
});

test('cached neighbourhood matches a fresh solve after motion, new proximity and a reopened face',()=>{
  const moving=cloth();
  const original=moving.pos.slice();
  function compare(z,fold=false){
    moving.pos.set(original);
    moving.pos[11]=z;
    if(fold)moving.pos[7]=0;
    moving.data.fill(0);
    const fresh=cloth();
    fresh.pos.set(moving.pos);
    fresh.raw.set(moving.raw);
    const r=moving.solve(),s=fresh.solve();
    equal(r.before,s.before);equal(r.after,s.after);
    near(r.maxBeforeM,s.maxBeforeM);near(r.maxAfterM,s.maxAfterM);
    deepEqual(moving.data,fresh.data);
    return r.before;
  }
  equal(compare(.002),0);
  equal(compare(.002),0);
  equal(compare(.0012),1);
  moving.raw[11]=-.002;
  equal(compare(.0012),1);
  equal(compare(.02),0);
  equal(compare(.001,true),0);
  equal(compare(.001,true),0);
  equal(compare(.001),1);
});
