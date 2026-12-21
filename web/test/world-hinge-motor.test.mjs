import test from 'node:test';
import {deepEqual, equal, ok, rejects, throws} from 'node:assert/strict';
import {createWorld} from '@this-rs/3d/world';

const DT=1/60;
const sphere=radius=>({kind:'sphere',radius});
// A point-like 0.98 kg bob one metre from a fixed pivot, hinged about `axis`.
const pendulum=(options,{g=0,axis=[0,0,1]}={})=>({format:'this.world/1',scene:{version:'2',nodes:[
  {id:'base',position:[0,2,0],primitive:sphere(.05)},{id:'arm',position:[1,2,0],primitive:sphere(.125)}]},
  simulation:{gravity:[0,-g,0],bodies:[{id:'base',mode:'fixed',shape:sphere(.05),collisionGroups:[1,0]},
    {id:'arm',mode:'dynamic',shape:sphere(.125),density:120,friction:0}],
    joints:[{kind:'revolute',a:'base',b:'arm',anchorA:[0,0,0],anchorB:[-1,0,0],axisA:axis,axisB:axis,...(options?{options}:{})}]}});
const fresh=async(t,source,options)=>{const world=await createWorld(source,options);t.after(()=>world.dispose());return world;};
const inertia=world=>{const mass=world.rigidBodyKinematics('arm').mass;return {mass,I:2/5*mass*.125**2+mass};};
const near=(actual,expected,tolerance,label='')=>ok(Math.abs(actual-expected)<=tolerance,`${label} ${actual} vs ${expected} (±${tolerance})`);
const spin=(body,atTick,z)=>({body,atTick,force:[0,0,0],torque:[0,0,z]});

test('hinge stops hold a pendulum under gravity and a pushed arm in zero gravity',async t=>{
  const world=await fresh(t,pendulum({limits:[-.6,.4]},{g:9.81})), free=await fresh(t,pendulum(undefined,{g:9.81}));
  deepEqual(world.jointState(0),{joint:0,tick:0,angle:0,angularVelocity:0,limits:[-.6,.4]});
  let lowest=0;
  for(let i=0;i<600;i++){world.step();free.step();lowest=Math.min(lowest,world.jointState(0).angle);}
  near(world.jointState(0).angle,-.6,2e-4,'rest angle');
  near(lowest,-.6,1e-3,'deepest overshoot');
  near(world.jointState(0).angularVelocity,0,1e-3);
  // The pose agrees with the reported angle: the bob sits on the stop radius.
  const [x,y]=world.pose('arm').position;
  near(Math.atan2(y-2,x),-.6,2e-4,'pose angle');
  // Control: the same pendulum without stops swings far past it.
  let swing=0;
  const control=await fresh(t,pendulum(undefined,{g:9.81}));
  for(let i=0;i<60;i++){control.step();swing=Math.min(swing,control.jointState(0).angle);}
  ok(swing<-1.2,'unlimited swing reached '+swing);
  equal(control.jointState(0).limits,undefined);
  // Upper stop, pushed by a host torque in zero gravity.
  const pushed=await fresh(t,pendulum({limits:[-.6,.4]}));
  for(let i=0;i<240;i++)pushed.step([],{wrenches:[spin('arm',i,1)]});
  near(pushed.jointState(0).angle,.4,5e-4,'upper stop');
});

test('a velocity motor follows its stated law: implicit ramp, torque cap, both directions and axes',async t=>{
  const world=await fresh(t,pendulum({motor:{velocity:2,damping:5,maxForce:100}}));
  const {I}=inertia(world);
  let oracle=0;
  const first=world.step();
  oracle=(I*oracle+5*DT*2)/(I+5*DT);
  near(world.jointState(0).angularVelocity,oracle,1e-6,'first tick');
  near(first.motors[0].torque,5*2/(1+5*DT/I),1e-9,'first torque');
  for(let i=1;i<240;i++){world.step();oracle=(I*oracle+5*DT*2)/(I+5*DT);
    near(world.jointState(0).angularVelocity,oracle,6e-3,'tick '+i);}
  // The hinge constraint itself costs a little torque at speed: 0.2% short of the target.
  near(world.jointState(0).angularVelocity,2,5e-3,'settles on the target');
  // Saturated: constant torque, so speed grows as cap·t/I until the law lets go.
  const capped=await fresh(t,pendulum({motor:{velocity:2,damping:1e4,maxForce:.5}}));
  for(let i=1;i<=60;i++){
    const receipt=capped.step();
    equal(receipt.motors[0].torque,.5);
    near(capped.jointState(0).angularVelocity,.5*i*DT/I,2e-4,'capped tick '+i);
  }
  // A reversed target about another axis.
  const reversed=await fresh(t,pendulum({motor:{velocity:-1.5,damping:1e6,maxForce:8}},{axis:[0,1,0]}));
  for(let i=0;i<60;i++)ok(Math.abs(reversed.step().motors[0].torque)<=8);
  near(reversed.jointState(0).angularVelocity,-1.5,1e-3);
  ok(reversed.jointState(0).angle<-1.2);
  // Controlled defects in the oracle: wrong sign and a missing motor.
  ok(Math.abs(world.jointState(0).angularVelocity-(-2))>3);
  const idle=await fresh(t,pendulum());
  for(let i=0;i<60;i++)equal(idle.step().motors,undefined);
  equal(idle.jointState(0).angularVelocity,0);equal(idle.jointState(0).motor,undefined);
});

test('equal and opposite: two free bodies on one axis keep zero angular momentum',async t=>{
  const box=(x,y,z)=>({kind:'box',halfExtents:[x,y,z]});
  const source={format:'this.world/1',scene:{version:'2',nodes:[
    {id:'hub',position:[0,3,0],primitive:{kind:'box',width:.4,height:.4,depth:.4}},
    {id:'rotor',position:[0,3,0],primitive:{kind:'box',width:1,height:.2,depth:.2}}]},
    simulation:{gravity:[0,0,0],bodies:[{id:'hub',mode:'dynamic',shape:box(.2,.2,.2),density:500,collisionGroups:[1,0]},
      {id:'rotor',mode:'dynamic',shape:box(.5,.1,.1),density:300,collisionGroups:[2,0]}],
      joints:[{kind:'revolute',a:'hub',b:'rotor',anchorA:[0,0,0],anchorB:[0,0,0],axisA:[0,0,1],axisB:[0,0,1],
        options:{motor:{velocity:3,damping:.4,maxForce:50}}}]}};
  const world=await fresh(t,source);
  const about=id=>{const {mass}=world.rigidBodyKinematics(id);return id==='hub'?mass*(.4**2+.4**2)/12:mass*(1**2+.2**2)/12;};
  const Ia=about('hub'), Ib=about('rotor'), reduced=Ia*Ib/(Ia+Ib);
  let oracle=0;
  for(let i=0;i<90;i++){
    world.step();oracle=(reduced*oracle+.4*DT*3)/(reduced+.4*DT);
    const wa=world.rigidBodyKinematics('hub').angularVelocity[2], wb=world.rigidBodyKinematics('rotor').angularVelocity[2];
    near(wb-wa,oracle,2e-3*Math.max(1,oracle),'relative speed tick '+i);
    near(Ia*wa+Ib*wb,0,1e-4,'angular momentum tick '+i);
    ok(wa<0&&wb>0);
  }
  ok(oracle>2,'the pair spun up to '+oracle+' rad/s');
});

test('under gravity a brake creeps at load/damping, holds below its cap and slips above it',async t=>{
  for(const damping of [50,1e5]){
    const world=await fresh(t,pendulum({motor:{velocity:0,damping,maxForce:20}},{g:9.81}));
    const {mass}=inertia(world);
    for(let i=0;i<120;i++)world.step();
    const state=world.jointState(0), load=mass*9.81*Math.cos(state.angle);
    near(state.motor.torque,load,load*2e-3,'holding torque equals the gravity moment');
    near(state.angularVelocity,-load/damping,Math.max(2e-6,load/damping*6e-3),'creep for damping '+damping);
  }
  // Cap below the 9.63 N·m load: the arm falls at (load - cap)/I.
  const slipping=await fresh(t,pendulum({motor:{velocity:0,damping:1e5,maxForce:5}},{g:9.81}));
  const {mass,I}=inertia(slipping);
  for(let i=0;i<6;i++)equal(slipping.step().motors[0].torque,5);
  near(slipping.jointState(0).angularVelocity,-(mass*9.81-5)/I*6*DT,1e-3,'slip rate');
  // Control: with no brake the same arm falls at load/I.
  const falling=await fresh(t,pendulum(undefined,{g:9.81}));
  for(let i=0;i<6;i++)falling.step();
  near(falling.jointState(0).angularVelocity,-mass*9.81/I*6*DT,2e-3,'free fall');
});

test('braking after a host push: stop time and work budget agree with the capped torque',async t=>{
  const cap=.5, push=2, world=await fresh(t,pendulum({motor:{velocity:0,damping:1e5,maxForce:cap}}));
  const {I}=inertia(world);
  let motorWork=0, hostWork=0, peak=0, ticks=0, travelled=0;
  const advance=options=>{
    const before=world.jointState(0).angle, receipt=world.step([],options), [motor]=receipt.motors;
    const travel=world.jointState(0).angle-before;
    ok(Math.abs(motor.torque)<=cap);
    near(motor.work,motor.torque*travel,1e-12,'work is torque × angle travelled');
    ok(Math.abs(motor.work)<=cap*Math.abs(travel)+1e-12,'work budget');
    motorWork+=motor.work;travelled+=travel;
    if(options)hostWork+=push*travel;
  };
  for(let i=0;i<30;i++)advance({wrenches:[spin('arm',i,push)]});
  peak=world.jointState(0).angularVelocity;
  // The brake does not know the host torque in advance: it lags it by one tick.
  near(peak,(push-cap)*29*DT/I+push*DT/I,2e-3,'speed after the push');
  while(world.jointState(0).angularVelocity>1e-6&&ticks<400){advance();ticks++;}
  near(ticks,peak*I/cap/DT,1.5,'ticks to stop');
  near(world.jointState(0).angularVelocity,0,1e-6);
  ok(motorWork<0&&hostWork>0);
  // Energy returns to zero: what the host put in, the brake took out. The
  // remainder is integration error of the 60 Hz step, reported, not explained.
  const residual=hostWork+motorWork;
  ok(Math.abs(residual)<.03*hostWork,`host ${hostWork} J, brake ${motorWork} J, residual ${residual} J`);
  t.diagnostic(JSON.stringify({hostWork,motorWork,residual,ticks,travelled}));
  // Controlled defect: the wrong sign of brake work breaks the balance.
  ok(Math.abs(hostWork-motorWork)>.5*hostWork);
});

test('reading joint state changes nothing; restore and cold replay reproduce motor receipts',async t=>{
  const source=pendulum({limits:[-.5,.9],motor:{velocity:1.2,damping:30,maxForce:3}},{g:9.81});
  const watched=await fresh(t,source), blind=await fresh(t,source), cold=await fresh(t,source);
  let warm;
  for(let i=0;i<150;i++){
    const options=i>=40&&i<60?{wrenches:[spin('arm',i,-2)]}:undefined;
    const before=watched.checkpoint();
    for(let k=0;k<3;k++)watched.jointState(0);
    deepEqual(watched.checkpoint(),before);
    const receipt=watched.step([],options);
    deepEqual(blind.step([],options),receipt,'tick '+i);
    deepEqual(cold.step(receipt.commands,{wrenches:receipt.wrenches}),receipt);
    if(i===70)warm=await fresh(t,source,{snapshot:watched.checkpoint()});
    else if(i>70)deepEqual(warm.step(receipt.commands,{wrenches:receipt.wrenches}),receipt,'restored tick '+i);
  }
  deepEqual(blind.checkpoint(),watched.checkpoint());
  deepEqual(warm.checkpoint(),watched.checkpoint());
  deepEqual(warm.jointState(0),watched.jointState(0));
  // The 3 N·m motor cannot lift the 9.6 N·m load: the arm rests on its lower
  // stop while the motor keeps pressing upward at its cap.
  const state=watched.jointState(0);
  near(state.angle,-.5,2e-3,'lower stop');
  equal(state.motor.torque,3);
  const journal=watched.journal();
  journal.at(-1).motors[0].torque=99;
  ok(watched.journal().at(-1).motors[0].torque<=3,'receipts are detached');
});

test('options are validated before any world exists; state is offered for hinges only',async t=>{
  const bad=[{},{limits:[.1,.4]},{limits:[-.4,-.1]},{limits:[-4,1]},{limits:[0,0]},{limits:[-.1]},{limits:[-.1,NaN]},
    {motor:{velocity:1,damping:1}},{motor:{velocity:1,maxForce:1}},{motor:{damping:1,maxForce:1}},
    {motor:{velocity:101,damping:1,maxForce:1}},{motor:{velocity:1,damping:0,maxForce:1}},{motor:{velocity:1,damping:1,maxForce:0}},
    {motor:{velocity:1,damping:1,maxForce:1e7}},{motor:{velocity:1,damping:1,maxForce:1,position:0}},
    {motor:{velocity:NaN,damping:1,maxForce:1}},{limits:[-.5,.5],contacts:false},null,[]];
  for(const options of bad){
    const source=pendulum();source.simulation.joints[0].options=options;
    await rejects(createWorld(source),TypeError,JSON.stringify(options));
  }
  const slider=pendulum();
  slider.simulation.joints=[{kind:'prismatic',a:'base',b:'arm',anchorA:[0,0,0],anchorB:[-1,0,0],axis:[1,0,0],limits:[-.5,.5]}];
  const withOptions=structuredClone(slider);withOptions.simulation.joints[0].options={limits:[-.1,.1]};
  await rejects(createWorld(withOptions),TypeError);
  const ball=pendulum();ball.simulation.joints=[{a:'base',b:'arm',anchorA:[0,0,0],anchorB:[-1,0,0],options:{limits:[-.1,.1]}}];
  await rejects(createWorld(ball),TypeError);
  const world=await fresh(t,slider);
  throws(()=>world.jointState(0),/revolute joints only/);
  for(const index of [-1,1,.5,'0',undefined])throws(()=>world.jointState(index),/Unknown joint/);
  const hinge=await createWorld(pendulum({limits:[-.5,.5]}));
  hinge.dispose();
  throws(()=>hinge.jointState(0),/disposed/);
});
