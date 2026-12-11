import test from 'node:test';
import {deepEqual, equal, ok, rejects, throws} from 'node:assert/strict';
import {createWorld} from '@this-rs/3d/world';
import {MOTION_STEP as dt} from '@this-rs/3d/motion';

const jumpSpeed=4,g=9.81;
const fixture=({enabled=true,actorPosition=[0,0,0],obstacles=[]}={})=>({
  format:'this.world/1',
  scene:{version:'2',nodes:[
    {id:'walker',position:actorPosition,primitive:{kind:'sphere'}},
    ...obstacles.map(([id,position])=>({id,position,primitive:{kind:'box'}})),
  ]},
  simulation:{gravity:[0,-g,0],actors:[{id:'walker',speed:3,...(enabled?{jumpSpeed}:{})}],
    bodies:obstacles.map(([id,,halfExtents])=>({id,mode:'fixed',shape:{kind:'box',halfExtents}}))},
});
const fresh=async(t,source,options)=>{const world=await createWorld(source,options);t.after(()=>world.dispose());return world;};
const intent=(world,move=[0,0])=>world.actor('walker').intent(move,world.tick,{jump:true});
const near=(actual,expected,tol)=>ok(Math.abs(actual-expected)<=tol,`${actual} ≉ ${expected} (±${tol})`);

test('a current supported jump follows fixed ticks, ignores midair retrigger and can jump again after landing',async t=>{
  const world=await fresh(t,fixture()), initial=world.pose('walker').position[1];
  let maxY=initial, landedAt;
  for(let n=1;n<=75;n++){
    const receipt=world.step(n===1||n===9?[intent(world,[1,0])]:
      [world.actor('walker').intent([1,0],world.tick)]);
    const actor=receipt.events[0];
    maxY=Math.max(maxY,actor.position[1]);
    if(n===1){equal(actor.jump,'launched');equal(actor.grounded,false);}
    if(n===9)equal(actor.jump,'unsupported');
    // Free-flight y_n = y0 + n v0 Δt − (Δt² g)n(n−1)/2.
    if(n<=30)near(actor.position[1],initial+n*jumpSpeed*dt-n*(n-1)*g*dt**2/2,.0002);
    if(actor.grounded&&!landedAt)landedAt=n;
  }
  near(maxY-initial,jumpSpeed**2/(2*g),.04);
  ok(landedAt>=47&&landedAt<=52,`landing tick: ${landedAt}`);
  ok(world.pose('walker').position[0]>3.6,'horizontal move stays available during jump/landing');
  equal(world.step([intent(world)]).events[0].jump,'launched');
});

test('a low ceiling stops upward velocity and the next tick descends without overlap',async t=>{
  const world=await fresh(t,fixture({obstacles:[['ceiling',[0,1.35,0],[2,.10,2]]]}));
  equal(world.step([intent(world)]).events[0].jump,'launched');
  let bump;
  for(let i=0;i<5&&!bump;i++){
    const event=world.step().events[0];
    if(event.ceilingHit)bump=event;
  }
  ok(bump);
  // Ceiling lower face = 1.25, default capsule top = centre + 0.55.
  ok(bump.position[1]+.55<=1.25+.0001);
  const next=world.step().events[0];
  ok(next.position[1]<bump.position[1]);
  ok(!Object.hasOwn(next,'ceilingHit'));
  near(next.position[1],bump.position[1]-g*dt*dt,.0002);
});

test('jump ground probe uses the actual support, not a stale ground flag or merely vertical velocity',async t=>{
  const world=await fresh(t,fixture({actorPosition:[0,1.3,0],obstacles:[['ledge',[0,1,0],[1,.3,1]]]}));
  const takeOff=world.step([intent(world)]).events[0];
  equal(takeOff.jump,'launched','body above the floor can jump from an authored support');
  near(takeOff.position[1],1.3+.57+jumpSpeed*dt,.0002);
  const walkOff=await fresh(t,fixture({actorPosition:[0,1.3,0],obstacles:[['ledge',[0,1,0],[1,.3,1]]]}));
  for(let i=0;i<34;i++)walkOff.step([walkOff.actor('walker').intent([1,0],walkOff.tick)]);
  const off=walkOff.pose('walker').position;
  ok(off[0]>1.4&&off[1]>.8,`falling just beyond the ledge: ${off}`);
  equal(walkOff.step([intent(walkOff)]).events[0].jump,'unsupported');
});

test('jump receipts replay exactly and same-build restoration retains airborne velocity',async t=>{
  const source=fixture(), live=await fresh(t,source), replay=await fresh(t,source);
  let restored;
  for(let i=0;i<65;i++){
    const commands=i===0||i===8?[intent(live,[1,0])]:[];
    const receipt=live.step(commands);
    if(i===0)deepEqual(receipt.commands,[{actor:'walker',observedAt:0,move:[1,0],jump:true}]);
    if(restored)deepEqual(restored.step(receipt.commands),receipt);
    deepEqual(replay.step(receipt.commands),receipt);
    if(i===19)restored=await fresh(t,source,{snapshot:live.checkpoint()});
  }
  deepEqual(restored.pose('walker'),live.pose('walker'));
  deepEqual(replay.journal(),live.journal());
});

test('jump is opt-in and malformed or stale intent leaves the entire tick untouched',async t=>{
  const source=fixture(), world=await fresh(t,source), before=world.checkpoint();
  throws(()=>world.step([{...intent(world),jump:1}]),/actor command/);
  throws(()=>world.step([{...intent(world),observedAt:1}]),/stale/);
  throws(()=>world.step([intent(world)],{wrenches:[{body:'missing',atTick:0,force:[1,0,0]}]}),/wrench/);
  deepEqual(world.checkpoint(),before);
  deepEqual(world.journal(),[]);
  const disabled=await fresh(t,fixture({enabled:false}));
  equal(disabled.step([intent(disabled)]).events[0].jump,'disabled');
  const ordinary=disabled.step([disabled.actor('walker').intent([0,0],disabled.tick)]);
  ok(!Object.hasOwn(ordinary.commands[0],'jump')&&!Object.hasOwn(ordinary.events[0],'jump'));
  const noGravity=fixture();
  noGravity.simulation.gravity=[0,0,0];
  await rejects(createWorld(noGravity),/Invalid actor/);
});
