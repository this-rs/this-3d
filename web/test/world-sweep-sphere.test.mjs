import test from 'node:test';
import {deepEqual, equal, ok, throws} from 'node:assert/strict';
import {createWorld} from '@this-rs/3d/world';

const box=(x,y,z)=>({kind:'box',halfExtents:[x,y,z]});
const ball=radius=>({kind:'sphere',radius});
const b=(id,mode,shape)=>({id,mode,shape});
const n=(id,position,extra)=>({id,position,primitive:{kind:'box'},...extra});
const fresh=async(t,source,options)=>{const world=await createWorld(source,options);t.after(()=>world.dispose());return world;};
const scene=(nodes,simulation)=>({format:'this.world/1',scene:{version:'2',nodes},simulation});
const sweep=(center,direction=[1,0,0],maxDistance=20,radius=.2)=>({center,direction,maxDistance,radius});
const near=(actual,expected,tolerance=1e-5)=>ok(Math.abs(actual-expected)<=tolerance,`${actual} ≠ ${expected}`);
const nearVector=(actual,expected,tolerance)=>actual.forEach((v,i)=>near(v,expected[i],tolerance));

test('thin-face sphere sweep returns centre distance and contact-facing normal; short and clear paths miss',async t=>{
  const world=await fresh(t,scene([n('slab',[3,5,0]),n('decoration',[0,5,0])],{
    bodies:[b('slab','fixed',box(.01,.5,.5))],
  }));
  const query=sweep([-3,5,0],[10,0,0]);
  const hit=world.sweepSphere(query);
  equal(hit.id,'slab');equal(hit.part,0);equal(hit.tick,0);equal(hit.initialOverlap,false);
  near(hit.distance,5.79);
  nearVector(hit.center,[2.79,5,0]);
  nearVector(hit.normal,[-1,0,0]);
  equal(world.sweepSphere({...query,maxDistance:5.7}),undefined);
  equal(world.sweepSphere({...query,center:[-3,6,0]}),undefined);
  equal(world.sweepSphere(sweep([0,5,3],[0,-1,0])),undefined,'implicit floor is not scanned');
  hit.center[0]=99;hit.normal[0]=99;
  nearVector(world.sweepSphere(query).center,[2.79,5,0]);
  nearVector(world.sweepSphere(sweep([-3,5,0],[.01,0,0])).normal,[-1,0,0]);
  const oblique=world.sweepSphere(sweep([-3,5.6,0]));
  nearVector(oblique.normal,[-Math.sqrt(.75),.5,0],.02);
});

test('zero-distance starting overlap blocks outward motion, including inside large authored boxes',async t=>{
  for(const extent of [3,3.01,5]){
    const world=await fresh(t,scene([n('volume',[0,10,0],{rotation:[0,0,30]})],{
      bodies:[b('volume','fixed',box(extent,.5,1))],
    }));
    const inside=sweep([0,10,0],[1,1,0]);
    deepEqual(world.sweepSphere(inside),{id:'volume',mode:'fixed',part:0,tick:0,distance:0,center:[0,10,0],
      initialOverlap:true,normal:null});
    const normal=[-.5,Math.sqrt(.75),0];
    const center=normal.map((value,i)=>inside.center[i]+value*2);
    const hit=world.sweepSphere(sweep(center,normal.map(x=>-x),4,.2));
    near(hit.distance,1.3,1e-4);
    nearVector(hit.normal,normal,1e-4);
    equal(world.sweepSphere(sweep(center,normal,4,.2)),undefined);
  }
});

test('exact ties use lexical body IDs then authored compound part, even after restore and with filters',async t=>{
  const shapes=['zeta','alpha'];
  for(const order of [shapes,[...shapes].reverse()]){
    const source=scene(order.map(id=>n(id,[3,5,0])),{
      bodies:order.map(id=>b(id,id==='alpha'?'kinematic':'fixed',{kind:'compound',parts:[
        {shape:ball(.3),position:[0,0,2]},
        {shape:box(.2,.3,.2)},
        {shape:box(.2,.3,.2)},
      ]})),
    });
    const world=await fresh(t,source);
    const query=sweep([0,5,0]);
    const winner=world.sweepSphere(query);
    equal(winner.id,'alpha');equal(winner.part,1);
    equal(world.sweepSphere({...query,mode:'fixed'}).id,'zeta');
    equal(world.sweepSphere({...query,excludeBodyIds:['alpha']}).id,'zeta');
    equal(world.sweepSphere({...query,excludeBodyIds:['alpha','zeta']}),undefined);
    const restored=await fresh(t,source,{snapshot:world.checkpoint()});
    deepEqual(restored.sweepSphere(query),winner);
  }
});

test('reads changing committed positions but never changes ticks, checkpoints or receipts',async t=>{
  const source=scene([n('lift',[2,5,0]),n('fall',[8,-4.1,0])],{
    bodies:[b('lift','kinematic',box(.3,.3,.3)),b('fall','dynamic',ball(.1))],
    paths:[{id:'lift',keys:[{tick:0,position:[2,5,0]},{tick:2,position:[4,5,0]}]}],
  });
  const world=await fresh(t,source), reference=await fresh(t,source);
  const query=sweep([0,5,0]), fallQuery=sweep([0,-4.1,0]);
  for(let tick=0;tick<5;tick++){
    const snapshot=world.checkpoint();
    const journal=world.journal();
    const selected=world.sweepSphere(query);
    equal(selected.tick,tick);
    near(selected.distance,1.5+Math.min(tick,2));
    equal(world.sweepSphere(fallQuery)?.id,tick?undefined:'fall');
    const restored=await fresh(t,source,{snapshot});
    deepEqual(restored.sweepSphere(query),selected);
    deepEqual(world.checkpoint(),snapshot);
    deepEqual(world.journal(),journal);
    deepEqual(world.step(),reference.step());
    deepEqual(world.checkpoint(),reference.checkpoint());
  }
});

test('rejects malformed, unbounded and degenerate requests before traversal',async t=>{
  const world=await fresh(t,scene([n('actor',[0,0,0])],{actors:[{id:'actor'}]}));
  const query=sweep([0,0,0]);
  const snapshot=world.checkpoint();
  for(const invalid of [undefined,[],{...query,center:[0,0,10001]},{...query,center:[0,,0]},
    {...query,radius:Infinity},{...query,radius:.00001},{...query,direction:[0,0,0]},
    {...query,direction:[0,0,1e-10]},{...query,direction:[1e5,0,0]},
    {...query,maxDistance:10001},{...query,maxDistance:0},{...query,mode:'actor'},
    {...query,excludeBodyIds:['actor']},{...query,maxHits:2}]){
    throws(()=>world.sweepSphere(invalid),TypeError);
  }
  equal(world.sweepSphere(query),undefined);
  deepEqual(world.checkpoint(),snapshot);
  ok(!Object.hasOwn(world.actor('actor'),'sweepSphere'));
  world.dispose();
  throws(()=>world.sweepSphere(query),/disposed/);
});

test('large bounded distance and direction report finite metre-valued travel',async t=>{
  const world=await fresh(t,scene([n('face',[0,5,0])],{bodies:[b('face','fixed',box(.25,1,1))]}));
  const result=world.sweepSphere(sweep([-10000,5,0],[10000,0,0],10000,.25));
  near(result.distance,9999.5,.005);
  nearVector(result.center,[-.5,5,0],.005);
  nearVector(result.normal,[-1,0,0],.002);
});

test('true initial overlap outranks a numerical zero-distance cast without an initial intersection',async t=>{
  const source=scene([n('alpha',[0,5,0]),n('omega',[-.7,5.25,0])],{
    bodies:[b('alpha','fixed',{kind:'capsule',radius:.25,halfHeight:.25}),b('omega','fixed',ball(.3))],
  });
  const world=await fresh(t,source);
  // A positive gap along the capsule's straight side is beneath the
  // conservative cast tolerance but not the exact intersection predicate.
  const query=sweep([-.5000005,5.25,0],[1,0,0],2,.25);
  const boundary=world.sweepSphere({...query,excludeBodyIds:['omega']});
  equal(boundary.id,'alpha');
  equal(boundary.distance,0);
  equal(boundary.initialOverlap,false);
  deepEqual(world.overlapSphere({center:query.center,radius:query.radius}).hits.map(hit=>hit.id),['omega']);
  deepEqual(world.sweepSphere(query),{id:'omega',mode:'fixed',part:0,tick:0,distance:0,center:query.center,
    initialOverlap:true,normal:null});
});

test('near an f32 endpoint, the reported distance never exceeds the caller bound',async t=>{
  const world=await fresh(t,scene([n('face',[3,5,0])],{bodies:[b('face','fixed',box(.01,.5,.5))]}));
  const endpoint=5.79;
  const query=sweep([-3,5,0]);
  equal(world.sweepSphere({...query,maxDistance:endpoint-.00005}),undefined);
  const room=world.sweepSphere({...query,maxDistance:endpoint+.00005});
  near(room.distance,endpoint,.00002);
  ok(room.distance<=endpoint+.00005);
  // Nominal exact endpoints can round to either side in the backend.
  const atBound=world.sweepSphere({...query,maxDistance:endpoint});
  if(atBound)ok(atBound.distance<=endpoint);
});

test('rotated capsule cap witnesses reflect, including translated targets, without changing side policy',async t=>{
  for(const [angle,origin] of [[45,[0,5,0]],[-45,[3,7,-2]]]){
    const source=scene([n('cap',origin,{rotation:[0,0,angle]})],{
      gravity:[0,0,0],bodies:[b('cap','fixed',{kind:'capsule',radius:.375,halfHeight:1})],
    });
    const world=await fresh(t,source);
    const u=[-Math.sign(angle)*Math.SQRT1_2,Math.SQRT1_2,0];
    const query=(s,z=-3)=>sweep(origin.map((v,i)=>v+s*u[i]+(i===2?z:0)),[0,0,1],6,.125);
    const snapshot=world.checkpoint();
    const restored=await fresh(t,source,{snapshot});
    for(const sign of [-1,1]){
      const q=query(sign*1.3), hit=world.sweepSphere(q);
      equal(hit.id,'cap');equal(hit.initialOverlap,false);
      near(hit.distance,2.6,5e-6);
      nearVector(hit.normal,[sign*.6*u[0],sign*.6*u[1],-.8],5e-6);
      const witness=hit.center.map((v,i)=>v-.125*hit.normal[i]);
      const endpoint=origin.map((v,i)=>v+sign*u[i]);
      near(Math.hypot(...witness.map((v,i)=>v-endpoint[i])),.375,5e-6);
      deepEqual(restored.sweepSphere(q),hit);
    }
    const seam=world.sweepSphere(query(1));
    near(seam.distance,2.5,5e-4);
    nearVector(seam.normal,[0,0,-1],.003);
    equal(world.sweepSphere(query(1.55)),undefined);
    equal(world.sweepSphere(query(0,-.4999)).initialOverlap,true);
    equal(world.sweepSphere(query(0,-.5001)).initialOverlap,false);
    equal(world.sweepSphere({...query(1.3),excludeBodyIds:['cap']}),undefined);
    deepEqual(world.checkpoint(),snapshot);
  }
});
