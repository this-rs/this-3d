import {test} from 'node:test';
import {equal,ok} from 'node:assert/strict';
import {MOTION_STEP as dt} from '../src/motion.js';
import {createSwimmerLoads} from '../src/swimmer-loads.js';
import {createSwimmerPhysics} from '../src/swimmer-physics.js';

const near=(x,y,tol=1e-8)=>ok(Math.abs(x-y)<tol,`${x} vs ${y}`);
const still=()=>({wave:0});
// Symmetric prone rig in lateral / forward metres. All section centres
// are coplanar, so the waterline bisects every cap at y=0.
const rig=[
  [.38,.88],[-.38,.88],[.11,-.91],[-.11,-.91],[0,.66],
  [.19,.44],[-.19,.44],[0,.38],[0,0],[.34,.63],[-.34,.63],
  [.1,-.43],[-.1,-.43],[0,.81],
];
function frame(elapsed,{y=-.6,x=0,z=0,yaw=0,hand=0,lift=0,pull=0}={}){
  const c=Math.cos(yaw),s=Math.sin(yaw);
  const points=rig.map(([side,ahead],i)=>{
    const f=ahead-(i===hand?pull:0);
    return {x:x-c*side-s*f,y:y+(i===hand?lift:0),z:z+s*side-c*f};
  });
  return {elapsed,x,z,yaw,points};
}

test('articulated caps displace zero, half or all 82.5 litres without static torque',()=>{
  for(const [y,fraction] of [[.5,0],[0,.5],[-.5,1]]){
    const {sample}=createSwimmerLoads({density:1030,gravity:9.8});
    const load=sample(frame(0,{y}),still);
    near(load.displacedVolume,.0825*fraction);
    near(load.buoyancy,1030*9.8*.0825*fraction);
    near(load.pitchTorque,0);
    near(load.rollTorque,0);
    near(load.drag,0);
    near(load.propulsion,0);
    equal(load.dragArea>0,fraction>0);
  }
});

test('vertical pressure opposes relative motion and follows a rising free surface',()=>{
  function drag(speed){
    const {sample}=createSwimmerLoads();
    sample(frame(0),still);
    return sample(frame(dt,{y:-.6+dt*speed}),still).drag;
  }
  ok(drag(1)<0);
  near(drag(1),-drag(-1));
  near(drag(1),4*drag(.5));
  for(const y of [0,-.6]){
    const {sample}=createSwimmerLoads();
    const load=sample(frame(0,{y}),()=>({wave:0,vertical:.35}));
    if(y===0)ok(load.drag>0);
    else near(load.drag,0);
  }
});

test('a submerged rig advected with the water column supplies no artificial propulsion',()=>{
  const {sample,reactions}=createSwimmerLoads();
  const k=.08,depth=7;
  const water={wave:0,wavenumber:k,currentX:1,currentZ:-1.6,driftX:.4,driftZ:-.2,vertical:.9};
  const gain=Math.exp(-k*depth);
  const x=dt*(.4+.6*gain),z=dt*(-.2-1.4*gain);
  sample(frame(0,{y:-depth-dt*.9*gain}),()=>water);
  const load=sample(frame(dt,{x,z,y:-depth}),()=>water);
  near(load.propulsion,0);
  near(load.drag,0);
  for(const station of reactions)near(Math.hypot(station.fx,station.fy,station.fz),0);
});

test('a backward hand pull creates thrust, recovery resists it and body translation alone adds none',()=>{
  function thrust(pull,y=-.6){
    const {sample}=createSwimmerLoads();
    sample(frame(0,{y}),still);
    return sample(frame(dt,{y,pull,z:-.85*dt}),still).propulsion;
  }
  ok(thrust(dt)>0);
  ok(thrust(-dt)<0);
  near(thrust(0),0);
  near(thrust(dt,.5),0);
});

test('a single hand pressing down lifts that side and pitches the swimmer nose up',()=>{
  const results=[0,1].map(hand=>{
    const {sample}=createSwimmerLoads();
    sample(frame(0),still);
    const loads=sample(frame(dt,{hand,lift:-dt}),still);
    const solver=createSwimmerPhysics();
    solver.update({elapsed:0,floor:-4});
    const state=solver.update({elapsed:dt,floor:-4,loads});
    ok(loads.drag>0&&loads.pitchTorque>0&&state.pitch>0);
    near(state.displacedVolume,loads.displacedVolume);
    near(state.buoyancy,loads.buoyancy);
    near(state.drag,loads.drag);
    ok(state.velocity>0&&state.support===0);
    return {loads,state};
  });
  const [a,b]=results;
  ok(a.loads.rollTorque>0&&a.state.roll>0);
  near(a.loads.rollTorque,-b.loads.rollTorque);
  near(a.state.roll,-b.state.roll);
  near(a.state.pitch,b.state.pitch);
});

test('turning and translating a stroke leaves forces and body-frame moments unchanged',()=>{
  function stroke(yaw,x,z){
    const {sample}=createSwimmerLoads();
    sample(frame(0,{x,z,yaw,y:.01}),still);
    return sample(frame(dt,{x:x-dt*Math.sin(yaw),z:z-dt*Math.cos(yaw),yaw,
      y:.01,lift:-.015,pull:.025}),still);
  }
  const reference=stroke(0,0,0);
  for(const yaw of [-1.4,Math.PI/2,Math.PI]){
    const turned=stroke(yaw,43,-17);
    for(const key of Object.keys(reference))near(turned[key],reference[key]);
  }
});

test('fresh poses after a seek or reset cannot launch the swimmer',()=>{
  const {sample,reset}=createSwimmerLoads();
  sample(frame(1),still);
  for(const elapsed of [1,.5,2,2+dt]){
    if(elapsed>2)reset();
    const pose={x:elapsed*42,z:-elapsed*18,y:-2-elapsed,pull:.17*elapsed};
    for(const time of [elapsed,elapsed+dt]){
      const load=sample(frame(time,pose),still);
      near(load.drag,0);
      near(load.propulsion,0);
      near(load.rollTorque,0);
      near(load.pitchTorque,0);
    }
  }
});

test('foot support unloads progressively as the submerged rig takes weight',()=>{
  const solver=createSwimmerPhysics();
  const {sample}=createSwimmerLoads();
  const dry=solver.update({elapsed:0,floor:.2});
  equal(dry.support,1);
  const loads=sample(frame(0,{y:0}),still);
  const target=1-loads.buoyancy/(73*9.81);
  const first=solver.update({elapsed:dt,floor:-.8,loads});
  ok(first.support<1&&first.support>target);
  const wading=solver.update({elapsed:2,floor:-.8,loads});
  ok(wading.grounded);
  near(wading.support,target);
  const afloat=solver.update({elapsed:4,floor:-5,loads:sample(frame(4),still)});
  ok(!afloat.grounded);
  near(afloat.support,0);
});

test('water receives the displaced volume and pressure relative to the local current',()=>{
  function drift(currentX,y=0){
    const {sample,reactions}=createSwimmerLoads();
    sample(frame(0,{y}),still);
    const load=sample(frame(dt,{y,x:dt}),()=>({wave:0,currentX}));
    near(reactions.reduce((sum,r)=>sum+r.volume,0),load.displacedVolume);
    return reactions.reduce((sum,r)=>sum+r.fx,0);
  }
  ok(drift(0)>0);
  near(drift(1),0);
  near(drift(2),-drift(0));
  ok(drift(1,-.6)>0);
  near(drift(1,.5),0);
});

test('palm orientation redirects pressure and changes pull without changing buoyancy',()=>{
  function row(ny,nz,pull=2*dt,z=0){
    const {sample,reactions}=createSwimmerLoads();
    sample(frame(0),still);
    const pose=frame(dt,{pull,z});
    Object.assign(pose.points[0],{nx:0,ny,nz});
    const result=sample(pose,still);
    const palm=reactions.find(p=>p.radius===.044);
    near(result.drag,-palm.fy);
    return result;
  }
  const flat=row(0,1),slice=row(1,0),tilted=row(1,1);
  near(flat.buoyancy,slice.buoyancy);
  ok(flat.propulsion>tilted.propulsion&&tilted.propulsion>slice.propulsion);
  ok(tilted.drag<0&&row(-1,1).drag>0);
  near(tilted.drag,row(-2,-2).drag);
  near(flat.propulsion,row(0,-1).propulsion);
  near(row(1,1,0,-dt).propulsion,0);
});

test('a contact slice excludes sediment below a thin moving film',()=>{
  function litres(y,waterDepth){
    const {sample}=createSwimmerLoads();
    return sample(frame(0,{y}),()=>({wave:0,waterDepth})).displacedVolume*1000;
  }
  equal(litres(0,0),0);
  equal(litres(-.4,.01),0);
  ok(litres(0,.01)>0&&litres(0,.01)<litres(0,.05));
  near(litres(0,.20),41.25);
  near(litres(-.25,.5),82.5);
});
