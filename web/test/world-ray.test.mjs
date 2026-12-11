import {deepEqual,equal,ok,throws} from 'node:assert/strict';
import test from 'node:test';
import {createWorld} from '@this-rs/3d/world';

const box=(x,y,z)=>({kind:'box',halfExtents:[x,y,z]});
const ball=radius=>({kind:'sphere',radius});
const b=(id,mode,shape)=>({id,mode,shape});
const n=(id,position,extra)=>({id,position,primitive:{kind:'box'},...extra});
const query=(origin,direction=[1,0,0],maxDistance=20)=>({origin,direction,maxDistance});
const near=(actual,expected)=>{
  equal(actual.length,expected.length);
  ok(Math.hypot(...actual.map((x,i)=>x-expected[i]))<2e-5,`${actual} ≠ ${expected}`);
};

test('trusted ray uses transformed compound parts, not the body origin or render meshes',async t=>{
  const rightAngle=Math.SQRT1_2;
  const source={format:'this.world/1',scene:{version:'2',nodes:[
    n('proxy',[2,3,0],{quaternion:[0,0,rightAngle,rightAngle]}),
    n('decoration',[0,4.6,0]),
    n('actor',[.6,4.1,0]),
  ]},simulation:{actors:[{id:'actor'}],bodies:[
    b('proxy','fixed',{kind:'compound',parts:[
      {shape:box(.15,.3,.8),position:[1,0,0],rotation:[0,rightAngle,0,rightAngle]},
      {shape:ball(.2),position:[-1,0,0]},
    ]}),
  ]}};
  const w=await createWorld(source);t.after(()=>w.dispose());
  const observation=w.actor('actor').observe();
  const hit=w.raycast(query([0,4.6,0],[10,0,0]));
  equal(hit.id,'proxy');equal(hit.tick,0);
  near([hit.distance],[1.7]);near(hit.position,[1.7,4.6,0]);near(hit.normal,[-1,0,0]);
  equal(w.raycast(query([0,4.6,0],[10,0,0],1.6)),undefined);
  equal(w.raycast(query([0,3,0])),undefined);
  equal(w.raycast(query([4,8,0],[0,-1,0])),undefined); // The implicit floor is out of scope.
  const inside=w.raycast(query([2,4.6,0]));
  near(inside.position,[2.3,4.6,0]);near(inside.normal,[-1,0,0]);
  hit.position[0]=100;hit.normal[0]=100;
  near(w.raycast(query([0,4.6,0])).position,[1.7,4.6,0]);
  deepEqual(w.actor('actor').observe(),observation);
});

test('tie order is stable across input order and index rebuilds',async t=>{
  const nodes=[n('zeta',[2,2,0]),n('alpha',[2,2,0])];
  for(const order of [nodes,[...nodes].reverse()]){
    const source={format:'this.world/1',scene:{version:'2',nodes:order},simulation:{
      bodies:order.map(({id})=>b(id,'fixed',ball(.5))),
    }};
    const w=await createWorld(source);t.after(()=>w.dispose());
    const ray=query([0,2,0]);
    equal(w.raycast(ray).id,'alpha');
    equal(w.raycast(query([0,2,0],[1,0,0],1.5)).distance,1.5);
    near(w.raycast(query([0,2.3,0])).normal,[-.8,.6,0]);
    const restored=await createWorld(source,{snapshot:w.checkpoint()});t.after(()=>restored.dispose());
    deepEqual(restored.raycast(ray),w.raycast(ray));
  }
});

test('queries read committed positions and are byte-for-byte inert across replay and restore',async t=>{
  const source={format:'this.world/1',scene:{version:'2',nodes:[n('lift',[2,4,0]),n('outlier',[14,-4.1,0])]},
    simulation:{bodies:[b('lift','kinematic',box(.5,.3,.2)),b('outlier','dynamic',ball(.1))],
      paths:[{id:'lift',keys:[{tick:0,position:[2,4,0]},{tick:2,position:[4,4,0]}]}],
    }};
  const ray=query([0,4,0]), outlierRay=query([10,-4.1,0]);
  const start=await createWorld(source);t.after(()=>start.dispose());
  equal(start.raycast(outlierRay).id,'outlier');
  const initial=start.checkpoint();
  const restored=await createWorld(source,{snapshot:initial});t.after(()=>restored.dispose());
  const control=await createWorld(source,{snapshot:initial});t.after(()=>control.dispose());
  for(const tick of [0,1,2,3]){
    const checkpoint=restored.checkpoint(),journal=restored.journal();
    const actual=restored.raycast(ray);
    deepEqual(actual,start.raycast(ray));
    equal(actual.tick,tick);
    near(actual.position,[Math.min(tick,2)+1.5,4,0]);
    deepEqual(restored.checkpoint(),checkpoint);
    deepEqual(restored.journal(),journal);
    if(tick>0)equal(restored.raycast(outlierRay),undefined);
    deepEqual(restored.step(),control.step());
    deepEqual(restored.checkpoint(),control.checkpoint());
    start.step();
  }
  const later=await createWorld(source,{snapshot:restored.checkpoint()});t.after(()=>later.dispose());
  deepEqual(later.raycast(ray),restored.raycast(ray));
});

test('rejects malformed, degenerate and unbounded rays; disposed state is inaccessible',async()=>{
  const w=await createWorld({format:'this.world/1',scene:{version:'2',nodes:[n('visual',[0,0,0])]}});
  const valid=query([0,0,0]);
  for(const malformed of [undefined,[],{...valid,origin:[0,Infinity,0]},{...valid,origin:[0,0,10001]},
    {...valid,direction:[0,0,0]},{...valid,direction:[0,1e-10,0]},{...valid,direction:[1e5,0,0]},
    {...valid,direction:[0,,0]},{...valid,maxDistance:0},{...valid,maxDistance:Infinity},
    {...valid,maxDistance:10001},{...valid,layer:1}]){
    throws(()=>w.raycast(malformed),TypeError);
  }
  equal(w.raycast(query([0,0,0],[1,0,0],10000)),undefined);
  w.dispose();
  throws(()=>w.raycast(valid),/disposed/);
});
