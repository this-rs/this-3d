import test from 'node:test';
import {deepEqual,equal,ok,throws} from 'node:assert/strict';
import {createCrossing,crossingDuration,createWaterExit,exitDuration} from '../examples/descent/crossing.js';
import {createSwimmer} from '../examples/descent/swimmer.js';
import {createRunoff} from '../examples/descent/runoff.js';
import {createAvatar} from '../examples/descent/avatar.js';
import {createSurfaceWake} from '../src/surface-wake.js';
import {createLake} from '../examples/descent/wake-surface.js';
import {elevation,grid} from '../examples/descent/site.js';
import {createFooting} from '../examples/descent/footing.js';
import {buildRings} from '../presentation/planet-rings.js';

// Only these two terrain rings intersect the route, including the folded
// seam at z = -48. Keep production wake spacing on a shorter chart.
function setup(t){
  const bands={...grid,minStep:grid.minStep*2**5,levels:2};
  const height=createFooting(bands,buildRings({...bands,height:elevation}));
  const lod={level:0,blend:1},groundAt=(x,z)=>height(x,z,lod);
  const wake=createSurfaceWake({size:64,span:6,groundAt});
  const avatar=createAvatar({height:groundAt,light:{uniforms:{}}});
  const lake=createLake(wake);
  const runoff=createRunoff({groundAt,surfaceAt:lake.height,onImpact:wake.impact});
  const simulate=createSwimmer({groundAt,avatar,wake,lake,runoff,upload:()=>{},close:()=>false,viewportHeight:()=>720});
  const advance=createCrossing({groundAt,obstacles:[],simulate});
  t.after(()=>{avatar.dispose();runoff.dispose();});
  return {advance,groundAt,simulate,wake};
}

test('preparing a wake or viewing an approach cannot leave a hidden trail',()=>{
  const contacts=[];
  const view={groundAt:()=>1,obstacles:[],simulate(p){
    if(p.footContact)contacts.push(p.z);
    return {};
  }};
  createCrossing(view,{footContact:false})(13.68);
  const visible=createCrossing(view);
  visible(0);
  deepEqual(contacts,[]);
  visible(6);
  ok(contacts.length>1&&contacts.at(-1)<contacts[0]);
});

test('the crossing walks, wades, dives and surfaces in one continuous take at 20 and 60 Hz',t=>{
  function run(rate){
    const {advance,groundAt,simulate,wake}=setup(t);
    const frames=[];
    let prior;
    for(let i=0;i<=crossingDuration*rate;i++){
      const {progress,look}=advance(i/rate);
      // The renderer reads the same pose again with an orbiting camera.
      // It must neither drive the body twice nor change the swim heading.
      const state=simulate(look);
      const {x,z,heading,elapsed,distance,yaw,pitch,detail,pace}=look;
      const {base,velocity,support,submersion,swim,hydro}=state;
      equal(state.yaw,heading);
      deepEqual(look.hydro,hydro);
      ok([yaw,pitch,detail,pace,base,velocity,submersion].every(Number.isFinite));
      ok(base>=groundAt(x,z)-1e-6&&support>=0&&support<=1);
      if(progress<1)ok(!distance&&!elapsed&&!swim&&!wake.active);
      if(prior){
        ok(progress>=prior.progress&&progress<=1);
        ok(distance>=prior.distance&&distance-prior.distance<5/rate);
        ok(Math.abs(base-prior.base)<3/rate);
        ok(Math.abs(yaw-prior.yaw)<2/rate&&Math.abs(pitch-prior.pitch)<2/rate);
      }
      prior={progress,distance,base,yaw,pitch};
      if(i%(rate/20)===0)frames.push({...prior,x,z,elapsed,pace,swim,velocity,submersion,hydro,dive:look.dive});
    }
    throws(()=>advance(-1),RangeError);
    throws(()=>advance(NaN),RangeError);
    throws(()=>advance(0),RangeError);
    return {frames,wake:wake.snapshot()};
  }
  const reference=run(60);
  deepEqual(run(20),reference);
  const {frames,wake}=reference;
  const phases=[
    f=>f.progress===1&&f.pace>3&&f.hydro.support===1,
    f=>f.hydro.support>.35&&f.hydro.support<.85&&f.hydro.waterFraction>.1,
    f=>f.swim===1&&!f.dive&&f.submersion<.25&&f.hydro.support<.01,
    f=>f.dive>0&&f.velocity<-.3&&f.submersion>1,
    f=>f.dive<0&&f.velocity>.3&&f.submersion>.5,
    f=>f.dive===0&&f.swim===1&&f.submersion<.15,
  ];
  let phase=0;
  for(const frame of frames)if(phases[phase]?.(frame))phase++;
  equal(phase,phases.length);
  ok(frames.at(-1).distance>22&&frames.at(-1).z< -58);
  ok(wake.some(h=>Math.abs(h)>.001));
});

test('the lake exit frames real hand motion and reaches dry ground at different display rates',t=>{
  function run(rate){
    const {groundAt,simulate}=setup(t);
    const exit=createWaterExit({walkHeight:groundAt,obstacles:[],simulate});
    const frames=[];
    for(let i=0;i<=exitDuration*rate;i++){
      const {progress,look}=exit(i/rate);
      equal(progress,1);
      if(i%(rate/20)===0)frames.push(look);
    }
    throws(()=>exit(-1),RangeError);
    throws(()=>exit(0),/backwards/);
    ok(groundAt(frames.at(-1).x,frames.at(-1).z)>0);
    return frames;
  }
  const frames=run(20);
  deepEqual(frames,run(60));
  ok(frames[0].hydro.waterFraction>.5);
  equal(frames[80].handFocus,1);
  equal(frames.at(-1).handFocus,0);
  equal(frames.at(-1).hydro.waterFraction,0);
});
