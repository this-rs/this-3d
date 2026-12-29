import {test} from 'node:test';
import {ok,equal,deepEqual} from 'node:assert/strict';
import {createWalker,advanceWalker,runSpeed} from '../examples/descent/walk.js';
import {createExertion,sprintSpeed} from '../examples/descent/exertion.js';
import {createFootLoads} from '../examples/descent/foot-loads.js';

function trial({fitness=.5,power=.5,grade=0,hz=60}={}){
  const walk=createWalker((x,z)=>2-grade*z,[],{swim:true,inertia:true,fitness,power});
  const pose={x:0,z:0,yaw:0,distance:0,elapsed:0};
  function advance(seconds,controls={forward:1,sprint:true}){
    for(let i=0;i<seconds*hz;i++)advanceWalker(walk,pose,controls,1/hz);
    return {...pose.exertion,speed:Math.hypot(pose.vx,pose.vz)};
  }
  return {advance,pose};
}

test('Sprint peak and duration depend on separate power and aerobic capacity, terrain and prior work',()=>{
  const trained=trial({fitness:1}),novice=trial({fitness:0}),strong=trial({power:1}),hill=trial({grade:.08});
  const peak=trained.advance(2);
  ok(peak.speed>runSpeed&&strong.advance(2).speed>peak.speed);
  ok(hill.advance(2).speed<peak.speed);
  const spent=trained.advance(6);
  ok(spent.speed<peak.speed&&spent.speed>novice.advance(8).speed);
  ok(hill.advance(6).energy<spent.energy);
  ok(spent.oxygenDeficit>.2&&spent.ventilation>peak.ventilation&&spent.oxygen>peak.oxygen);
  const coast=trained.advance(1,{});
  equal(coast.speed,0);
  ok(coast.breathsPerMinute>30);
  const again=trained.advance(2);
  ok(again.speed<peak.speed-.3);
  const rest=trained.advance(100,{});
  ok(rest.energy>.95&&rest.oxygenDeficit<.1&&rest.breathsPerMinute<17);
  ok(trained.advance(2).speed>again.speed+.3);
});

test('Sprint work follows motion, never an obstructed command, and does not boost a swim',()=>{
  for(const height of [1,-2]){
    const walk=createWalker(()=>height,height===1?[{x:0,z:-.5,radius:.25}]:[],{swim:true,inertia:true});
    const pose={x:0,z:0,yaw:0},baseline={...pose};
    for(let i=0;i<180;i++){
      walk(pose,{forward:1,sprint:true},1/60);
      walk(baseline,{forward:1},1/60);
    }
    equal(pose.z,baseline.z);
    equal(pose.exertion.sprint,0);
    if(height===1)equal(pose.exertion.energy,1);
  }
});

test('Independent bodies and ordinary running survive changes in display frequency',()=>{
  const reference=trial({hz:120});
  reference.advance(8);
  for(const hz of [15,30,60,144]){
    const {advance,pose}=trial({hz});
    const result=advance(8);
    ok(Math.abs(pose.distance-reference.pose.distance)<.17);
    ok(Math.abs(result.energy-reference.pose.exertion.energy)<.02);
    const ordinary=trial({hz}).advance(3,{forward:1,run:true});
    ok(Math.abs(ordinary.speed-runSpeed)<1e-6);
  }
  const pressures=createFootLoads({});
  ok(pressures.continuous({distance:0,x:0,z:0,elapsed:0},
    {distance:sprintSpeed*.2,x:0,z:sprintSpeed*.2,elapsed:.2}));
});

test('The portrait model uses simulated time and holds bounded signals at sustained effort',()=>{
  const exercise=createExertion({power:1,fitness:1}),saved={...exercise.state};
  deepEqual(exercise.update(0,{speed:5,sprint:true}),saved);
  for(let i=0;i<1800;i++){
    const speed=exercise.target({speed:runSpeed,sprint:true});
    ok(speed>=runSpeed&&speed<=sprintSpeed);
    const s=exercise.update(1/30,{speed,sprint:true});
    for(const k of ['energy','oxygenDeficit','effort','oxygen','sprint','ventilation'])ok(s[k]>=0&&s[k]<=1);
    ok(s.breathPhase>=0&&s.breathPhase<2*Math.PI);
  }
  const phase=exercise.state.breathPhase;
  exercise.update(1);
  ok(phase!==exercise.state.breathPhase);
});

test('Changing the profile in a live portrait retains effort history and breathing phase',()=>{
  const exercise=createExertion({power:0,fitness:.4});
  const run={speed:runSpeed,sprint:true};
  exercise.update(2,run);
  const old=exercise.target(run),saved={...exercise.state};
  exercise.setCapacity({power:1});
  deepEqual(exercise.state,saved);
  ok(exercise.target(run)>old+.6);
});
