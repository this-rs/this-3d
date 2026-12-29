import {test} from 'node:test';
import {ok,equal,deepEqual} from 'node:assert/strict';
import {createSwimmer} from '../examples/descent/swimmer.js';
import {createRunoff} from '../examples/descent/runoff.js';
import {createAvatar} from '../examples/descent/avatar.js';
import {createSurfaceWake} from '../src/surface-wake.js';
import {createLake} from '../examples/descent/wake-surface.js';
import {sceneStart} from '../examples/descent/scene-start.js';
import {createWalker,advanceWalker} from '../examples/descent/walk.js';
import {elevation} from '../examples/descent/site.js';

function setup(t,groundAt=()=>-5,terrain=false){
  const wake=createSurfaceWake({size:64,span:6,groundAt:terrain?groundAt:null});
  const avatar=createAvatar({height:groundAt,light:{uniforms:{}}});
  const lake=createLake(wake);
  const runoff=createRunoff({groundAt,surfaceAt:lake.height,onImpact:wake.impact});
  const simulate=createSwimmer({groundAt,avatar,wake,lake,runoff,upload:()=>{},close:()=>false,viewportHeight:()=>720});
  t.after(()=>{avatar.dispose();runoff.dispose();});
  return {avatar,runoff,simulate,wake,lake};
}

test('wind waves cross a stationary shoreline outside an inactive wake chart',()=>{
  const wake=createSurfaceWake({size:64,span:6}),lake=createLake(wake);
  const x=1.42,z=-45,eps=1e-5;
  const heights=[];
  for(let i=0;i<240;i++){
    const time=i/60;
    lake.time=time;
    const {wave,slopeX,slopeZ,vertical}=lake.sample(x,z);
    heights.push(wave);
    ok(Math.abs(wave)<.03);
    ok(Math.abs(slopeX-(lake.height(x+eps,z)-lake.height(x-eps,z))/(2*eps))<1e-7);
    ok(Math.abs(slopeZ-(lake.height(x,z+eps)-lake.height(x,z-eps))/(2*eps))<1e-7);
    lake.time=time-eps;
    const before=lake.height(x,z);
    lake.time=time+eps;
    ok(Math.abs(vertical-(lake.height(x,z)-before)/(2*eps))<1e-7);
  }
  ok(Math.min(...heights)<-.012&&Math.max(...heights)>.012);
  equal(wake.active,false);
});

test('a standing wader feels the lake clock in depth, displaced volume and load on the feet',t=>{
  const {simulate,wake}=setup(t,()=>-.6,true);
  const reference=createLake({sample:()=>({wave:0,slopeX:0,slopeZ:0})});
  const depths=[],forces=[],support=[];
  for(let i=0;i<=180;i++){
    const elapsed=i/60,time=12.3+elapsed;
    reference.time=time;
    const s=simulate({elapsed,time,z:-46});
    ok(Math.abs(s.depth-.6-reference.height(0,-46)-wake.sample(0,-46).wave)<.002);
    equal(s.base,-.6);
    depths.push(s.depth);
    forces.push(s.buoyancy);
    support.push(s.support);
  }
  const span=a=>Math.max(...a)-Math.min(...a);
  ok(span(depths)>.03&&span(forces)>10&&span(support)>.01);
});

test('the articulated swimmer and wake agree at 20, 60 and 120 presentation frames per second',t=>{
  function run(rate){
    const {simulate,wake}=setup(t);
    let s;
    for(let i=0;i<=rate*3;i++){
      const elapsed=i/rate,distance=1.3*elapsed;
      s=simulate({elapsed,distance,z:-distance,moving:true,pace:1.3,dive:elapsed<=1?1:-1});
    }
    return {s,wake:wake.pixels.slice()};
  }
  const ref=run(60);
  for(const rate of [20,120]){
    const {s,wake}=run(rate);
    for(const k of ['velocity','pitch','roll','buoyancy','base'])ok(Math.abs(ref.s[k]-s[k])<1e-6);
    deepEqual(wake,ref.wake);
  }
});

test('pressure yields the loaded hand and ankle in world space without twisting the opposite limbs',t=>{
  const {avatar}=setup(t);
  function stroke(yaw,scale){
    avatar.reset();
    const reactions=[{member:0,fx:40*scale,fy:0,fz:0},{member:2,fx:0,fy:50*scale,fz:0}];
    for(let i=0;i<20;i++){
      const elapsed=i/60,distance=1.55*elapsed;
      avatar.update({x:0,z:0,yaw,base:-2,speed:1.55,elapsed,distance,swim:1,support:0},undefined,reactions);
    }
    return avatar.points.map(({x,y,z})=>({x,y,z}));
  }
  for(const yaw of [0,Math.PI/2]){
    const unloaded=stroke(yaw,0);
    for(const scale of [1,-1,100]){
      const loaded=stroke(yaw,scale),sign=Math.sign(scale);
      const hand=sign*(unloaded[0].x-loaded[0].x),foot=sign*(unloaded[2].y-loaded[2].y);
      ok(hand>.03&&hand<.07);
      ok(foot>.008&&foot<.02);
      for(const i of [1,3,7,8])deepEqual(loaded[i],unloaded[i]);
    }
    deepEqual(stroke(yaw,0),unloaded);
  }
});

test('wading into and out of a sloping lake keeps the rolling heel and ball clear of the bed',t=>{
  for(const grade of [-.32,.32]){
    const groundAt=(x,z)=>-1.42+grade*z;
    const {simulate,avatar}=setup(t,groundAt,true);
    let walking=false,swimming=false,previous;
    for(let i=0;i<=125;i++){
      const elapsed=i/60,distance=1.2*elapsed,z=1.25-distance;
      const state=simulate({elapsed,distance,z,moving:true,pace:1.2,wetsuit:true});
      walking||=state.grounded&&!state.swimming;
      swimming||=!state.grounded&&state.swim===1;
      for(const {heel,ball} of avatar.soles)for(const p of [heel,ball])
        ok(p.y-groundAt(p.x,p.z)>-1e-6);
      const toes=avatar.points.slice(2,4).map(({x,y,z})=>({x,y,z}));
      if(previous)for(const [j,p] of toes.entries()){
        const q=previous[j];
        ok(Math.hypot(p.x-q.x,p.y-q.y,p.z-q.z)<.2,'a foot snapped at push-off or touchdown');
      }
      previous=toes;
    }
    ok(walking&&swimming);
  }
});

test('pushing off from treading water does not trigger a camera dive and a seek clears wetness',t=>{
  const {simulate,runoff,wake}=setup(t,(_,z)=>z>1?.5:-4);
  const walk=createWalker(()=>-4,[],{swim:true,inertia:true});
  const p={x:0,z:0,yaw:0,distance:0,elapsed:0,wetsuit:true};
  simulate(p);
  for(let i=1;i<=180;i++){
    const z=p.z;
    p.elapsed=i/60;
    p.moving=walk(p,{forward:1,run:true},1/60);
    p.pace=(z-p.z)*60;
    p.distance+=z-p.z;
    const s=simulate(p);
    p.hydro=s.hydro;
    ok(s.submersion<.25);
    ok(s.hydro.waterFraction>0&&s.hydro.waterFraction<=1.00001);
  }
  ok(wake.active);
  const dry=simulate({z:3,elapsed:p.elapsed+.01});
  equal(dry.support,1);
  equal(runoff.carried,0);
  equal(wake.active,false);
});

test('from dive to shore the legs take load as the full rig emerges and droplets leave the cloth',t=>{
  const {simulate,runoff}=setup(t,elevation);
  const walk=createWalker(elevation,[],{swim:true,inertia:true});
  const p={x:0,z:-56,yaw:Math.PI,distance:0,elapsed:0,wetsuit:false};
  const snapshots=[];
  for(let i=0;i<=570;i++){
    const z=p.z,elapsed=i/60;
    p.elapsed=elapsed;
    p.dive=elapsed<1.46?1:elapsed>=1.9&&elapsed<4.2?-1:0;
    p.moving=i>0&&walk(p,{forward:1,run:elapsed<6},1/60);
    p.distance+=p.z-z;
    p.pace=60*(p.z-z);
    const s=simulate(p);
    p.hydro=s.hydro;
    ok(s.base>=elevation(0,p.z)-1e-6);
    ok(s.support>=0&&s.support<=1);
    snapshots.push(s);
  }
  ok(snapshots.some(s=>s.submersion>1.3&&s.support===0));
  ok(snapshots.some(s=>s.emerge>.75&&s.velocity>.2));
  ok(snapshots.some(s=>s.depth<1&&s.depth>.5&&s.support>.35&&s.support<.9));
  const dry=snapshots.at(-1);
  ok(!dry.wet&&dry.support===1&&dry.buoyancy===0);
  ok(runoff.carried>.09);
});

test('a resting walker keeps drying between sparse redraws, including visible garment sections',t=>{
  const {simulate,avatar}=setup(t,(_,z)=>z<0?-.47:.25,true);
  for(let i=0;i<=240;i++)simulate({z:-.1,elapsed:i/60});
  const step=elapsed=>simulate({z:.1,distance:.2,elapsed}).hydro;
  const calf=()=>avatar.mesh.material.uniforms.sections.value[1];
  step(4+1/60);
  const fresh=step(6),initial=calf();
  const damp=step(60);
  ok(initial>.6&&calf()<initial&&calf()>.3);
  const fading=step(240);
  ok(fresh.drying&&damp.drying&&fading.drying);
  ok(fresh.wetness>damp.wetness&&damp.wetness>fading.wetness);
  ok(fresh.carried>damp.carried&&damp.carried>fading.carried);
  const dry=step(2400);
  equal(dry.drying,false);
  ok(dry.wetness<.001&&dry.carried<.0001&&calf()<.001);
});


test('walking forward from the wetsuit exit view drains both sleeves and the back on the way ashore',t=>{
  const {simulate,avatar,runoff}=setup(t,elevation);
  const walk=createWalker(elevation,[],{swim:true,inertia:true});
  const pose={...sceneStart('#sortie'),elapsed:0,distance:0};
  let state=simulate(pose);
  const {transport}=avatar.mesh.material.uniforms;
  ok(state.swim>.8);
  const drained=new Set();
  let activeDrops=false;
  for(let i=0;i<480&&pose.z<-43;i++){
    pose.hydro=state.hydro;
    advanceWalker(walk,pose,{forward:1,run:false},1/60);
    state=simulate(pose);
    // The sternum and the upper arms map to joint 1 and sections 6,7.
    for(const [probe,index] of [[7,1],[20,23],[21,24]]){
      equal(transport.value[index],Math.fround(runoff.transport[probe]));
      if(transport.value[index]>.02)drained.add(probe);
    }
    activeDrops||=runoff.mesh.visible;
  }
  equal(drained.size,3);
  ok(activeDrops);
  ok(!state.wet&&state.support===1);
  ok(state.hydro.carried>0&&state.hydro.drying);
  const retained=state.hydro.carried;
  const later=simulate({...pose,moving:false,elapsed:pose.elapsed+50});
  ok(later.hydro.carried<retained);
});

test('shore entry couples the same moving rig to liquid and sand during sparse redraws',async t=>{
  const {createShore}=await import('../examples/descent/shore.js');
  const {createSplash}=await import('../examples/descent/splash.js');
  const {stepTour}=await import('../examples/descent/step-tour.js');
  const {footResponse}=await import('../examples/descent/foot-response.js');
  const {createTracks}=await import('../examples/descent/tracks.js');
  const {worldFrame}=await import('../examples/descent/world.js');
  function passage(run,interval){
    const base=(_,z)=>Math.min(.7,.36*(44.7+z));
    const tracks=createTracks(worldFrame(),base);
    const groundAt=(x,z)=>base(x,z)-tracks.depthAt(x,z);
    const avatar=createAvatar({height:groundAt,light:{uniforms:{}}});
    const surfaceSample=(x,z)=>shore.sample(x,z)??lake.sample(x,z);
    const surfaceAt=(x,z)=>surfaceSample(x,z).wave;
    const splash=createSplash({groundAt,surfaceAt,surfaceSample,onLand:(...args)=>wake.impact(...args)});
    const wake=createSurfaceWake({groundAt,size:64,span:6,onImpact:splash.impact});
    const lake=createLake(wake);
    const shore=createShore({groundAt,lake,exchange:wake.exchange,size:48,deferPresentation:true});
    const runoff=createRunoff({groundAt,surfaceAt,sampleAt:surfaceSample,onImpact:wake.impact});
    const footLoads=footResponse({tracks,contact:base,groundAt,surfaceAt,onDeform:shore.refreshBed,
      walkId:1,trampling:{onLoad(){}},pebbles:{onLoad(){}}});
    const simulate=createSwimmer({groundAt,avatar,footLoads,wake,lake,shore,runoff,splash,
      upload:()=>{},close:()=>false,viewportHeight:()=>720});
    t.after(()=>{for(const item of [tracks,avatar,splash,shore,runoff])item.dispose();});
    let peak=0,entry,afloat;
    const tour=stepTour({walkHeight:base,tracks,simulate(p){
      const state=simulate(p);
      if(!entry&&splash.stats.emitted)entry={z:p.z,speed:p.pace};
      if(state.depth>1.45){
        afloat??=tracks.count;
        equal(tracks.count,afloat);
      }
      return state;
    }},run?'course-eau':'marche-eau');
    for(let i=0;i<=Math.round(60*tour.duration);i+=interval){
      tour(i/60);
      splash.update(i/60,true,720);
      peak=Math.max(peak,splash.stats.height);
    }
    const {skipped,emitted,waterHits}=splash.stats;
    equal(skipped,0);
    ok(entry.z< -44&&entry.z> -45.4);
    ok(peak>.05&&peak<=4.2**2/(2*9.81)+1e-6);
    ok(tracks.last.saturated&&tracks.last.waterDepth>.5);
    ok(waterHits>20);
    if(run)ok(afloat>0&&entry.speed>3.9);
    return {entry,emitted,waterHits,footprints:tracks.count};
  }
  const fast=passage(true,1),walk=passage(false,1);
  deepEqual(passage(true,12),fast);
  ok(walk.entry.speed<1.8&&fast.emitted>walk.emitted);
});

test('braking from the jogging view cannot rewind an airborne step on sparse redraws',t=>{
  // The player caps each slow frame at 100 ms. Vary key-up across both
  // halves of the stride, including the frame that changes camera detail.
  for(const pressed of [6,7,8,9,10,11,12]){
    const {simulate,avatar}=setup(t,elevation,true);
    const walk=createWalker(elevation,[],{swim:true,inertia:true});
    const pose={...sceneStart('#jogging'),distance:0,elapsed:0};
    pose.hydro=simulate(pose).hydro;
    for(let i=0;i<pressed+10;i++){
      const run=i<pressed,dt=i===0?1/60:.1;
      advanceWalker(walk,pose,{run,right:run?1:0},dt);
      if(!pose.moving)pose.elapsed+=dt;
      if(!run&&!pose.coasting)pose.moving=false;
      const state=simulate(pose);
      pose.hydro=state.hydro;
      if(run)continue;
      if(i===pressed)avatar.selectOutfit({close:true,portrait:true});
      const hip=avatar.points[8].y-state.base;
      ok(hip>.72,'the trailing leg must not drag the pelvis down');
      for(const foot of avatar.soles){
        ok(Math.abs(foot.travel)<.66,'the recovering foot stays within reach');
        if(i>=pressed+2)ok(foot.heel.y-state.base<.14,'no horizontal airborne leg at rest');
      }
    }
    ok(avatar.soles.every(foot=>foot.fixed&&foot.resting));
    equal(avatar.settling,false);
  }
});

test('Dry land sprint and stationary recovery share the same effort state with the rendered avatar',t=>{
  const ground=()=>2,{simulate,avatar}=setup(t,ground);
  const walk=createWalker(ground,[],{swim:true,inertia:true});
  const pose={x:0,z:0,yaw:0,distance:0,elapsed:0};
  let peak=0;
  for(let i=0;i<120;i++){
    advanceWalker(walk,pose,i<60?{forward:1,sprint:true}:{},1/30);
    if(!pose.moving)pose.elapsed+=1/30;
    pose.hydro=simulate(pose).hydro;
    equal(avatar.exertion,pose.exertion);
    peak=Math.max(peak,avatar.exertion.breathsPerMinute);
    if(i===59)ok(pose.pace>5);
  }
  equal(pose.moving,false);
  ok(avatar.exertion.breathsPerMinute>14&&avatar.exertion.breathsPerMinute<peak);
});
