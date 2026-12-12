import test from 'node:test';
import {deepEqual, equal, ok, throws} from 'node:assert/strict';
import {createSchool} from '@this-rs/3d/school';
import {createWorld} from '@this-rs/3d/world';
import {MOTION_STEP as dt} from '@this-rs/3d/motion';

const member=(id,centerOfMass=[0,0,0],linearVelocity=[0,0,0],gradient=[0,0,0])=>({
  state:{id,tick:7,mass:2,centerOfMass,linearVelocity},gradient,
});
const near=(x,y)=>ok(Math.abs(x-y)<1e-10,`${x} ≉ ${y}`);

test('pairs separate, cohere and match velocities in 3D, ignoring distant neighbours',()=>{
  const sample=createSchool({separation:6,cohesion:2,alignment:3,damping:0});
  const a=member('a'), b=member('b',[0,.25,0],[0,0,1]), c=member('c',[2,0,0]);
  const before=structuredClone([a,b,c]);
  const result=sample([c,a,b]);
  // Pair a,b has dy=.25, dvz=1 and a repulsion of 3 m/s². c is at the cutoff.
  deepEqual(result.map(x=>x.body),['a','b','c']);
  near(result[0].force[1],-5);
  near(result[0].force[2],6);
  near(result[1].force[1],5);
  near(result[1].force[2],-6);
  deepEqual(result[2],{body:'c',atTick:7,force:[0,0,0]});
  deepEqual(sample([b,c,a]),result);
  deepEqual([a,b,c],before);
  deepEqual(sample([a])[0].force,[0,0,0]);
  deepEqual(sample([]),[]);
  const overlap=sample([member('b'),a]);
  near(overlap[0].force[0],-12);
  near(overlap[1].force[0],12);
});

test('field following, damping, free-step speed and force caps are separate',()=>{
  const solo=member('one',[0,0,0],[1,0,0],[0,3,-4]);
  const force=createSchool({attraction:6,damping:2})([solo])[0].force;
  near(force[0],-4);
  near(force[1],6);
  near(force[2],-8);
  const target=createSchool({maxSpeed:1.01,attraction:40,damping:0})([
    member('one',[0,0,0],[1,0,0],[Number.MAX_VALUE,Number.MAX_VALUE,0])
  ])[0].force;
  ok(target[1]>0);
  near(Math.hypot(1+target[0]*dt/2,target[1]*dt/2),1.01);
  const limited=createSchool({maxForce:.1})([member('one',[0,0,0],[4,2,0])])[0].force;
  ok(limited[0]<0&&limited[1]<0&&Math.hypot(...limited)<=.1);
  near(Math.hypot(...limited),.1);
  deepEqual(createSchool({maxForce:0})([solo])[0].force,[0,0,0]);
});

test('soft bounds act independently on each axis, and configuration is captured once',()=>{
  const bounds={min:[0,0,0],max:[4,4,4]};
  const sample=createSchool({bounds});
  bounds.max[2]=20;
  const {force}=sample([member('a',[-1,2,3.8])])[0];
  ok(force[0]>0&&force[2]<0);
  equal(force[1],0);
  deepEqual(sample([member('a',[2,2,2])])[0].force,[0,0,0]);
});

test('rejects invalid limits, mixed ticks, duplicate IDs and malformed or unbounded batches',()=>{
  for(const config of [null,{radius:NaN},{separationRadius:3},{maxSpeed:0},{damping:-1},
    {maxForce:1e6+1},{bounds:{min:[0,0,0],max:[1,0,1]}},{misspelled:2}])
    throws(()=>createSchool(config));
  const sample=createSchool(), a=member('a'), b=member('b');
  b.state.tick++;
  throws(()=>sample([a,b]),/ticks/);
  throws(()=>sample([a,a]),/Duplicate/);
  for(const key of ['tick','mass','linearVelocity','centerOfMass'])
    throws(()=>sample([{...a,state:{...a.state,[key]:NaN}}]));
  for(const gradient of [[Infinity,0,0],[0,,1],[1,2],null])
    throws(()=>sample([{...a,gradient}]));
  throws(()=>sample(Array(1)));
  const crowd=Array.from({length:256},(_,i)=>member('fish-'+i));
  const rows=sample(crowd);
  equal(rows.length,256);
  ok(rows.every(({force})=>Math.hypot(...force)<=100));
  deepEqual(sample(crowd.reverse()),rows);
  throws(()=>sample([...crowd,a]),/256/);
});

test('Rapier integrates gradient steering and a same-build restore repeats it',async t=>{
  const source={format:'this.world/1',scene:{version:'2',nodes:[
    {id:'fish',position:[0,2,0],primitive:{kind:'sphere',radius:.1}},
  ]},simulation:{gravity:[0,0,0],bodies:[
    {id:'fish',mode:'dynamic',density:500,shape:{kind:'sphere',radius:.1}},
  ]}};
  const world=await createWorld(source);
  t.after(()=>world.dispose());
  const sample=createSchool({damping:0,attraction:2});
  const steer=w=>sample([{state:w.rigidBodyKinematics('fish'),gradient:[0,0,1]}]);
  const stale=steer(world);
  for(let i=0;i<30;i++)world.step([],{wrenches:steer(world)});
  throws(()=>world.step([],{wrenches:stale}),/stale/);
  const restored=await createWorld(source,{snapshot:world.checkpoint()});
  t.after(()=>restored.dispose());
  for(let i=0;i<30;i++){
    const expected=world.step([],{wrenches:steer(world)});
    deepEqual(restored.step([],{wrenches:steer(restored)}),expected);
  }
  const state=world.rigidBodyKinematics('fish');
  deepEqual(restored.rigidBodyKinematics('fish'),state);
  ok(Math.abs(state.linearVelocity[2]-1)<1e-5);
  ok(Math.abs(state.centerOfMass[2]-.5)<.01);
});
