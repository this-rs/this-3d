import test from 'node:test';
import {deepEqual, equal, ok, throws} from 'node:assert/strict';
import {createWorld} from '@this-rs/3d/world';
import {samplePrescribedFluid} from '@this-rs/3d/prescribed-fluid';

const radius=.5, dt=1/60;
const body=(id,mode,position,density=1)=>({id,mode,position,density});
const document=(items,gravity=0,character=false)=>({
  format:'this.world/1',
  scene:{version:'2',nodes:[
    ...items.map(({id,position})=>({id,position,primitive:{kind:'sphere',radius}})),
    ...(character?[{id:'pilot',position:[-10,0,0],primitive:{kind:'sphere',radius}}]:[]),
  ]},
  simulation:{gravity:[0,gravity,0],
    ...(character?{actors:[{id:'pilot'}]}:{}),
    bodies:items.map(({position,...spec})=>({...spec,shape:{kind:'sphere',radius}})),
  },
});
const fresh=async(t,source,options)=>{const world=await createWorld(source,options);t.after(()=>world.dispose());return world;};
const near=(actual,expected,tolerance)=>ok(Math.abs(actual-expected)<=tolerance,`${actual} ≉ ${expected} (±${tolerance})`);
const mass=4*Math.PI*radius**3/3;
const inertia=.4*mass*radius**2;
const angle=([,,z,w])=>2*Math.atan2(z,w);

test('one tick of force and torque changes linear and angular velocity without persisting',async t=>{
  const world=await fresh(t,document([body('dynamic','dynamic',[0,4,0])]));
  const force=[mass/dt,0,0], torque=[0,0,inertia/dt];
  const receipt=world.step([],{wrenches:[{body:'dynamic',atTick:0,force,torque}]});
  const first=world.pose('dynamic');
  const secondReceipt=world.step();
  const second=world.pose('dynamic');
  world.step();
  const third=world.pose('dynamic');
  // F Δt/m = 1 m/s; τ Δt/I = 1 rad/s. Subsequent ticks coast at those velocities.
  near(second.position[0]-first.position[0],dt,5e-6);
  near(third.position[0]-second.position[0],dt,5e-6);
  near(angle(second.rotation)-angle(first.rotation),dt,5e-6);
  near(angle(third.rotation)-angle(second.rotation),dt,5e-6);
  deepEqual(receipt.wrenches,[{body:'dynamic',atTick:0,force,torque}]);
  ok(!Object.hasOwn(secondReceipt,'wrenches'),'legacy receipts keep the old shape');
  force[0]=0; receipt.wrenches[0].torque[2]=0;
  near(world.journal()[0].wrenches[0].force[0],mass/dt,1e-12);
  near(world.journal()[0].wrenches[0].torque[2],inertia/dt,1e-12);
});

test('bad wrench or actor inputs reject the entire mixed batch before world mutation',async t=>{
  const source=document([
    body('a','dynamic',[0,4,0]),body('b','dynamic',[3,4,0]),body('wall','fixed',[6,4,0]),
    body('lift','kinematic',[8,4,0]),
  ],0,true);
  source.simulation.paths=[{id:'lift',keys:[{tick:0,position:[8,4,0]},{tick:2,position:[8,6,0]}]}];
  const world=await fresh(t,source), reference=await fresh(t,source);
  const a={body:'a',atTick:0,force:[10,0,0]};
  const pilot=world.actor('pilot').intent([1,0],0);
  const invalid=[
    {body:'b',atTick:1,torque:[1,0,0]}, {body:'b',atTick:0,force:[1e6,1e6,0]},
    {body:'b',atTick:0,force:[NaN,0,0]}, {body:'b',atTick:0,force:null},
    {body:'b',atTick:0,force:[0,,0]}, {body:'b',atTick:0},
    {body:'pilot',atTick:0,force:[0,1,0]}, {body:'wall',atTick:0,force:[0,1,0]},
    {body:'lift',atTick:0,force:[0,1,0]}, {...a,torque:[0,0,5]},
  ];
  const before=world.checkpoint();
  for(const entry of invalid)throws(()=>world.step([pilot],{wrenches:[a,entry]}),/Invalid or stale body wrench/);
  throws(()=>world.step([pilot],{wrenches:null}),/wrenches/);
  throws(()=>world.step([pilot],{wrenches:[a,a,a]}),/wrenches/);
  throws(()=>world.step([{...pilot,observedAt:1}],{wrenches:[a]}),/stale actor/);
  equal(world.tick,0);
  deepEqual(world.journal(),[]);
  deepEqual(world.checkpoint(),before);
  for(let i=0;i<5;i++){
    deepEqual(world.step(),reference.step());
    for(const id of ['a','b','wall','lift','pilot'])deepEqual(world.pose(id),reference.pose(id));
  }
});

test('canonical accepted wrench receipts reproduce from tick zero and checkpoint',async t=>{
  const source=document([body('a','dynamic',[0,4,0]),body('b','dynamic',[3,4,0])]);
  const world=await fresh(t,source), replay=await fresh(t,source);
  for(let tick=0;tick<4;tick++){
    const receipt=world.step([],{wrenches:[
      {body:'b',atTick:tick,torque:[0,0,-.8]},{body:'a',atTick:tick,force:[2,0,0]},
    ]});
    deepEqual(receipt.wrenches.map(x=>x.body),['a','b']);
    deepEqual(replay.step(receipt.commands,{wrenches:receipt.wrenches}),receipt);
  }
  const restored=await fresh(t,source,{snapshot:world.checkpoint()});
  for(let i=0;i<12;i++){
    const receipt=world.step([],{wrenches:i%2?[{body:'b',atTick:world.tick,force:[0,.8,0]}]:[]});
    for(const other of [replay,restored]){
      deepEqual(other.step(receipt.commands,{wrenches:receipt.wrenches}),receipt);
      deepEqual(other.pose('a'),world.pose('a'));
      deepEqual(other.pose('b'),world.pose('b'));
    }
  }
  equal(restored.journalStartTick,5);
});

test('a despawned dynamic body cannot receive or retain a wrench',async t=>{
  const world=await fresh(t,document([body('fall','dynamic',[40,-3.99,0])],-9.81));
  let despawn;
  for(let i=0;i<6&&!despawn;i++)
    despawn=world.step([],{wrenches:[{body:'fall',atTick:world.tick,force:[0,-10,0]}]}).despawned[0];
  equal(despawn.reason,'below-world');
  const before=world.tick;
  throws(()=>world.step([],{wrenches:[{body:'fall',atTick:before,force:[0,10,0]}]}),/wrench/);
  equal(world.tick,before);
});

test('prescribed-fluid sampler holds an independently balanced float through public World',async t=>{
  const source=document([body('float','dynamic',[0,3,0],500)],-9.81);
  const world=await fresh(t,source), control=await fresh(t,source);
  const fluid={surfaceY:3,density:1000,gravity:9.81};
  // Half-sphere immersed: the public fluid module supplies equal and opposite gravity.
  for(let i=0;i<60;i++){
    const center=world.pose('float').position;
    const result=samplePrescribedFluid(fluid,{sphere:{center,radius},centerOfMass:center});
    world.step([],{wrenches:[{body:'float',atTick:world.tick,force:result.force,torque:result.torque}]});
    control.step();
  }
  near(world.pose('float').position[1],3,.002);
  ok(control.pose('float').position[1]<2,'no-wrench control falls under gravity');
});
