import test from 'node:test';
import {deepEqual,equal,ok,throws} from 'node:assert/strict';
import {createWorld} from '@this-rs/3d/world';
import {createGrip} from '@this-rs/3d/grip';

const node=(id,position)=>({id,position,primitive:{kind:'sphere'}});
const source=()=>({
  format:'this.world/1',
  scene:{version:'2',nodes:[node('player',[0,0,0]),node('ball',[1,.2,0])]},
  simulation:{
    actors:[{id:'player'}],
    bodies:[{id:'ball',mode:'dynamic',density:30,shape:{kind:'sphere',radius:.2}}],
  },
});
const fresh=async(t,doc=source(),options)=>{
  const world=await createWorld(doc,options);
  t.after(()=>world.dispose());
  return world;
};
const options={actor:'player',bodies:['ball']};
const hold=(world,offset=[1,.5,0])=>({observedAt:world.tick,body:'ball',offset});
const unavailable={status:'unavailable',wrenches:[]};

test('a read-only proposal lifts a load, follows the player, then releases under gravity',async t=>{
  const doc=source(), world=await fresh(t,doc);
  const control=world.actor('player'), grip=createGrip(world,options);
  const snapshot=world.checkpoint();
  const first=grip.sample(hold(world));
  equal(first.status,'holding');
  let reads=0;
  const offset=[1,.5,0];
  Object.defineProperty(offset,'0',{get:()=>++reads===1?1:100});
  deepEqual(grip.sample(hold(world,offset)),first);
  equal(reads,1);
  ok(first.wrenches[0].force[1]>0&&first.wrenches[0].force[1]<=150);
  first.wrenches[0].force[1]=0;
  ok(grip.sample(hold(world)).wrenches[0].force[1]>0);
  deepEqual(world.checkpoint(),snapshot);
  deepEqual(world.journal(),[]);

  let replay;
  for(let i=0;i<180;i++){
    const command=i<160?hold(world):{observedAt:i,body:null};
    const proposed=grip.sample(command);
    equal(proposed.status,i<160?'holding':'released');
    const commands=i>=60&&i<90?[control.intent([1,0],i)]:[];
    const receipt=world.step(commands,{wrenches:proposed.wrenches});
    equal(!!receipt.wrenches,i<160);
    if(replay){
      deepEqual(replay.step(receipt.commands,{wrenches:receipt.wrenches}),receipt);
      deepEqual(replay.rigidBodyKinematics('ball'),world.rigidBodyKinematics('ball'));
    }
    if(i===44)replay=await fresh(t,doc,{snapshot:world.checkpoint()});
    if(i===59)ok(world.pose('ball').position[1]>.95,'lifted');
    if(i===159){
      ok(world.pose('player').position[0]>.9);
      const [x,y]=world.pose('ball').position;
      ok(Math.abs(x-2)<.03&&y>.95,'held after movement');
      ok(Math.hypot(...world.rigidBodyKinematics('ball').linearVelocity)<.1,'no orbit after stopping');
    }
  }
  ok(world.pose('ball').position[1]<.7,'fell after release');
});

test('both endpoints must be accessible, within reach, and the object observed each tick',async t=>{
  const doc=source();
  doc.scene.nodes.push(node('gate',[.5,.5,1.5]));
  doc.simulation.bodies.push({id:'gate',mode:'kinematic',shape:{kind:'box',halfExtents:[.03,.5,.3]}});
  doc.simulation.paths=[{id:'gate',keys:[
    {tick:0,position:[.5,.5,1.5]},{tick:2,position:[.5,.5,0]},
  ]}];
  const world=await fresh(t,doc),grip=createGrip(world,options);
  equal(grip.sample(hold(world)).status,'holding');
  deepEqual(grip.sample(hold(world,[.6,0,1.8])),unavailable,'gate blocks target only');
  deepEqual(createGrip(world,{...options,reach:.9}).sample(hold(world,[.8,0,0])),unavailable);
  world.step();
  world.step();
  deepEqual(grip.sample(hold(world)),unavailable,'gate closed during hold');
  const short=source();
  short.simulation.actors[0].sight=.8;
  const blind=await fresh(t,short);
  deepEqual(createGrip(blind,options).sample(hold(blind)),unavailable);
  const hollow=source();
  hollow.simulation.bodies[0].shape={kind:'compound',parts:[
    {shape:{kind:'sphere',radius:.1},position:[0,0,1]},
    {shape:{kind:'sphere',radius:.1},position:[0,0,-1]},
  ]};
  const compound=await fresh(t,hollow);
  equal(compound.actor('player').observe().visible[0].id,'ball');
  deepEqual(createGrip(compound,options).sample(hold(compound)),unavailable,'origin ray misses all parts');
});

test('permissions are detached, missing bodies do not leak status, and stale commands cannot apply',async t=>{
  const doc=source();
  doc.scene.nodes.push(node('other',[0,1,1]),node('stone',[-1,1,0]));
  doc.simulation.bodies.push({...doc.simulation.bodies[0],id:'other'},
    {...doc.simulation.bodies[0],id:'stone',mode:'fixed'});
  const world=await fresh(t,doc);
  for(const invalid of [{actor:'ghost'},{bodies:['player']},{bodies:['ball','ball']},
    {bodies:['ghost']},{bodies:['stone']},{reach:Infinity},{stiffness:0},{damping:-1},
    {maxTorque:NaN},{maxForce:1e7},{force:[1,0,0]}])
    throws(()=>createGrip(world,{...options,...invalid}));
  const bodies=['ball'],grip=createGrip(world,{actor:'player',bodies,maxForce:4});
  bodies.push('other');
  const command=hold(world);
  for(const body of ['other','ghost','stone','player'])
    deepEqual(grip.sample({...command,body}),unavailable);
  for(const invalid of [null,{},[],{...command,actor:'other'},{...command,body:null},
    {...command,body:1},{...command,offset:[1,,0]},{...command,offset:[Infinity,0,0]},
    {...command,offset:[2,2,0]},{...command,maxForce:1e6},{...command,observedAt:1}])
    throws(()=>grip.sample(invalid));
  const proposal=grip.sample(command);
  ok(Math.hypot(...proposal.wrenches[0].force)<=4);
  equal(world.tick,0);
  world.step();
  throws(()=>grip.sample(command),/stale/);
  throws(()=>world.step([],{wrenches:proposal.wrenches}),/stale/);
  equal(world.tick,1);
});

test('a removed body stays unavailable after restoring the same host permissions',async t=>{
  const doc=source();
  doc.scene.nodes[0].position=[20,-3.9,0];
  doc.scene.nodes[1].position=[21,-3.9,0];
  const world=await fresh(t,doc),grip=createGrip(world,options);
  equal(grip.sample(hold(world)).status,'holding');
  for(let i=0;i<20;i++)world.step();
  equal(world.removal('ball').reason,'below-world');
  deepEqual(grip.sample(hold(world)),unavailable);
  const restored=await fresh(t,doc,{snapshot:world.checkpoint()});
  deepEqual(createGrip(restored,options).sample(hold(restored)),unavailable);
});

test('off-centre grip caps the combined force and moment without changing the lever',async t=>{
  const doc=source();
  doc.scene.nodes[1].position=[1,1,0];
  const body=doc.simulation.bodies[0];
  body.velocity=[0,0,2];
  body.shape={kind:'compound',parts:[
    {shape:{kind:'sphere',radius:.1}},
    {shape:{kind:'sphere',radius:.1},position:[.4,0,0]},
  ]};
  const world=await fresh(t,doc);
  const xLever=world.pose('ball').position[0]-world.rigidBodyKinematics('ball').centerOfMass[0];
  ok(Math.abs(xLever+.2)<1e-6);
  for(const [maxForce,maxTorque] of [[2,40],[150,.1]]){
    const grip=createGrip(world,{...options,maxForce,maxTorque});
    const [{force,torque}]=grip.sample(hold(world,[1,1,0])).wrenches;
    const load=Math.hypot(...force),moment=Math.hypot(...torque);
    ok(load<=maxForce&&moment<=maxTorque);
    ok(Math.abs(load-maxForce)<1e-6||Math.abs(moment-maxTorque)<1e-6);
    ok(force[1]>0&&force[2]<0,'lift and damp transverse slip');
    ok(Math.abs(torque[1]+xLever*force[2])<1e-8);
    ok(Math.abs(torque[2]-xLever*force[1])<1e-8);
  }
});
