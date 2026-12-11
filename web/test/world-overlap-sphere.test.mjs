import test from 'node:test';
import {deepEqual, equal, ok, throws} from 'node:assert/strict';
import {createWorld} from '@this-rs/3d/world';

const box=(x,y,z)=>({kind:'box',halfExtents:[x,y,z]});
const ball=radius=>({kind:'sphere',radius});
const b=(id,mode,shape)=>({id,mode,shape});
const n=(id,position,extra)=>({id,position,primitive:{kind:'box'},...extra});
const fresh=async(t,source,options)=>{const world=await createWorld(source,options);t.after(()=>world.dispose());return world;};
const hit=(id,mode,...parts)=>({id,mode,parts});
const scene=(nodes,simulation)=>({format:'this.world/1',scene:{version:'2',nodes},simulation});

test('sphere overlap uses actual compound parts, including parent/part rotation and empty regions',async t=>{
  const tilt=Math.PI/8;
  const source=scene([
    n('proxy',[0,4,0],{quaternion:[0,0,Math.sin(tilt),Math.cos(tilt)]}),
    n('render-only',[0,4,0]),
    n('actor',[0,3.43,0]),
  ],{actors:[{id:'actor'}],bodies:[b('proxy','fixed',{kind:'compound',parts:[
    {shape:box(.08,1,.12),position:[0,0,1.2],rotation:[0,0,Math.SQRT1_2,Math.SQRT1_2]},
    {shape:ball(.18),position:[0,0,-1.2]},
    {shape:{kind:'capsule',radius:.1,halfHeight:.25},position:[.4,0,-1.2]},
  ]})]});
  const world=await fresh(t,source);
  const hits=(center,radius)=>world.overlapSphere({center,radius}).hits;
  deepEqual(hits([0,4,0],.25),[],'visual origin and overlapping actor do not count');
  deepEqual(hits([.6,4.6,1.2],.08),[hit('proxy','fixed',0)]);
  deepEqual(hits([.6,3.4,1.2],.08),[],'inside the rotated box AABB, outside its physical shape');
  deepEqual(hits([0,4,-1.2],.05),[hit('proxy','fixed',1)]);
  deepEqual(hits([.283,4.4,-1.2],.06),[hit('proxy','fixed',2)]);
  const grouped={center:[0,4,0],radius:2};
  deepEqual(world.overlapSphere(grouped),{tick:0,hits:[hit('proxy','fixed',0,1,2)],truncated:false});
  const restored=await fresh(t,source,{snapshot:world.checkpoint()});
  deepEqual(restored.overlapSphere(grouped),world.overlapSphere(grouped));
  deepEqual(hits([0,.01,0],.5),[],'implicit floor is outside the trusted body query');
});

test('lexical IDs and caps are independent of authored order, with mode and exclusion filters',async t=>{
  const definitions=[['zeta','fixed'],['delta','dynamic'],['alpha','kinematic']];
  for(const rows of [definitions,[...definitions].reverse()]){
    const source=scene(rows.map(([id])=>n(id,[0,3,0])),{gravity:[0,0,0],bodies:rows.map(([id,mode])=>b(id,mode,ball(.1)))});
    const world=await fresh(t,source);
    const query={center:[0,3,0],radius:.8};
    deepEqual(world.overlapSphere(query),{tick:0,hits:[
      hit('alpha','kinematic',0),hit('delta','dynamic',0),hit('zeta','fixed',0),
    ],truncated:false});
    deepEqual(world.overlapSphere({...query,maxHits:2}),{tick:0,hits:[
      hit('alpha','kinematic',0),hit('delta','dynamic',0),
    ],truncated:true});
    deepEqual(world.overlapSphere({...query,maxHits:1,mode:'dynamic'}),{tick:0,hits:[hit('delta','dynamic',0)],truncated:false});
    deepEqual(world.overlapSphere({...query,mode:'dynamic',excludeBodyIds:['delta','alpha']}).hits,[]);
    const returned=world.overlapSphere(query);
    returned.hits[0].parts[0]=99;
    equal(world.overlapSphere(query).hits[0].parts[0],0);
  }
});

test('queries read committed positions and despawns without modifying snapshots or receipts',async t=>{
  const source=scene([n('lift',[2,4,0]),n('outlier',[14,-4.1,0])],{
    bodies:[b('lift','kinematic',box(.25,.3,.2)),b('outlier','dynamic',ball(.1))],
    paths:[{id:'lift',keys:[{tick:0,position:[2,4,0]},{tick:2,position:[4,4,0]}]}],
  });
  const world=await fresh(t,source), reference=await fresh(t,source);
  const outlier={center:[14,-4.1,0],radius:.2};
  for(let tick=0;tick<=4;tick++){
    const snapshot=world.checkpoint(), journal=world.journal();
    const query={center:[Math.min(tick,2)+2,4,0],radius:.1};
    const expected={tick,hits:[hit('lift','kinematic',0)],truncated:false};
    deepEqual(world.overlapSphere(query),expected);
    deepEqual(world.overlapSphere(outlier).hits,tick===0?[hit('outlier','dynamic',0)]:[]);
    if(tick>0)deepEqual(world.overlapSphere({center:[2,4,0],radius:.1}).hits,[]);
    const restored=await fresh(t,source,{snapshot});
    deepEqual(restored.overlapSphere(query),expected);
    deepEqual(world.checkpoint(),snapshot);
    deepEqual(world.journal(),journal);
    deepEqual(world.step(),reference.step());
    deepEqual(world.checkpoint(),reference.checkpoint());
  }
});

test('validates the bounded trusted query and never gives it to actor ports',async t=>{
  const world=await fresh(t,scene([n('actor',[0,0,0]),n('fixed',[3,3,0])],{
    actors:[{id:'actor'}],bodies:[b('fixed','fixed',ball(.1))],
  }));
  const query={center:[0,0,0],radius:1};
  const snapshot=world.checkpoint();
  for(const invalid of [undefined,[],{...query,center:[0,,0]},{...query,center:[0,0,Infinity]},
    {...query,radius:0},{...query,radius:10001},{...query,mode:'visual'},
    {...query,maxHits:257},{...query,maxHits:1.5},{...query,excludeBodyIds:['actor']},
    {...query,excludeBodyIds:['fixed','fixed']},{...query,excludeBodyIds:null},{...query,layer:0}]){
    throws(()=>world.overlapSphere(invalid),TypeError);
  }
  deepEqual(world.checkpoint(),snapshot);
  ok(!Object.hasOwn(world.actor('actor'),'overlapSphere'));
  world.dispose();
  throws(()=>world.overlapSphere(query),/disposed/);
});

test('trusted host can choose a physical handle candidate before generating a bounded wrench',async t=>{
  const source=scene([n('payload',[0,3,0]),n('decor',[.1,3,0]),n('rack',[-.7,3,0])],{
    gravity:[0,0,0],bodies:[b('rack','fixed',box(.1,.5,.5)),b('payload','dynamic',ball(.3))],
  });
  const world=await fresh(t,source);
  const candidates=world.overlapSphere({center:[-.4,3,0],radius:.35,mode:'dynamic'});
  deepEqual(candidates,{tick:0,hits:[hit('payload','dynamic',0)],truncated:false});
  const body=candidates.hits[0].id;
  const wrench=world.pointSpring({body,localAnchor:[0,0,0],target:[1,3,0],
    stiffness:20,damping:4,maxForce:10,maxTorque:10});
  const receipt=world.step([],{wrenches:[wrench]});
  equal(receipt.wrenches[0].body,'payload');
  ok(world.rigidBodyKinematics('payload').linearVelocity[0]>0);
});

test('large fixed boxes remain solid to volume queries across the solver mesh threshold',async t=>{
  for(const size of [3,3.01,5]){
    const source=scene([n('solid',[0,8,0])],{bodies:[b('solid','fixed',box(size,size,size))]});
    const world=await fresh(t,source);
    const hits=x=>world.overlapSphere({center:[x,8,0],radius:.1}).hits;
    deepEqual(hits(0),[hit('solid','fixed',0)],`containment at half-extent ${size}`);
    deepEqual(hits(size+.05),[hit('solid','fixed',0)],`surface overlap at half-extent ${size}`);
    deepEqual(hits(size+.2),[],`outside at half-extent ${size}`);
  }
});

test('a rotated large compound part uses its committed kinematic transform and keeps its part index',async t=>{
  const rightAngle=Math.SQRT1_2;
  const source=scene([n('lift',[2,8,0],{quaternion:[0,0,rightAngle,rightAngle]})],{
    bodies:[b('lift','kinematic',{kind:'compound',parts:[
      {shape:ball(.2),position:[0,0,-1]},
      {shape:box(5,.3,.2),position:[1,0,0],rotation:[0,0,rightAngle,rightAngle]},
    ]})],
    paths:[{id:'lift',keys:[{tick:0,position:[2,8,0]},{tick:2,position:[14,8,0]}]}],
  });
  const world=await fresh(t,source);
  const hits=(w,x,y)=>w.overlapSphere({center:[x,y,0],radius:.05}).hits;
  deepEqual(hits(world,2,9),[hit('lift','kinematic',1)]);
  deepEqual(hits(world,6,9),[hit('lift','kinematic',1)],'combined rotations align the long axis horizontally');
  deepEqual(hits(world,2,9.5),[]);
  world.step();world.step();
  deepEqual(hits(world,2,9),[]);
  deepEqual(hits(world,14,9),[hit('lift','kinematic',1)]);
  const restored=await fresh(t,source,{snapshot:world.checkpoint()});
  deepEqual(hits(restored,14,9),hits(world,14,9));
});
