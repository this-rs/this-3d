import {test} from 'node:test';
import {ok,equal} from 'node:assert/strict';
import {createAvatar} from '../examples/descent/avatar.js';
import {createTracks} from '../examples/descent/tracks.js';
import {createFootLoads} from '../examples/descent/foot-loads.js';
import {createSwimmer} from '../examples/descent/swimmer.js';
import {createSurfaceWake} from '../src/surface-wake.js';
import {createRunoff} from '../examples/descent/runoff.js';
import {createTread} from '../examples/descent/tread.js';
import {worldFrame} from '../examples/descent/world.js';

test('a heel lands before the forefoot, then the heel lifts about the loaded ball',t=>{
  const avatar=createAvatar({height:()=>0,light:{uniforms:{}}});
  t.after(()=>avatar.dispose());
  let heelStrike,flat,toeOff;
  for(let i=0;i<88;i++){
    const elapsed=i/60,distance=1.75*elapsed;
    avatar.update({elapsed,distance,x:0,z:-distance,base:0,yaw:0,speed:1.75,swim:0});
    const {heel,ball}=avatar.soles[1];
    if(i<40)continue;
    if(!heelStrike&&Math.abs(heel.y)<1e-6&&ball.y>.018)heelStrike={...heel};
    if(heelStrike&&!flat&&Math.abs(ball.y)<1e-6){
      ok(Math.hypot(heel.x-heelStrike.x,heel.z-heelStrike.z)<1e-6);
      flat={...ball};
    }
    if(flat&&heel.y>.06){
      ok(Math.hypot(ball.x-flat.x,ball.y-flat.y,ball.z-flat.z)<1e-6);
      toeOff=true;
      break;
    }
  }
  ok(heelStrike&&flat&&toeOff);
});

test('a planted boot can turn about the ball without twisting through the shin',t=>{
  const avatar=createAvatar({height:()=>0,light:{uniforms:{}}});
  t.after(()=>avatar.dispose());
  let anchor;
  for(let i=0;i<18;i++){
    const elapsed=i/60,distance=1.75*elapsed,yaw=elapsed*5;
    avatar.update({elapsed,distance,x:0,z:-distance,base:0,yaw,speed:1.75,swim:0});
    const {heel,ball}=avatar.soles[1];
    const a=Math.atan2(heel.x-ball.x,heel.z-ball.z);
    ok(Math.abs(a-yaw)<.49);
    anchor??={...ball};
    ok(Math.hypot(ball.x-anchor.x,ball.z-anchor.z)<1e-5);
  }
});

test('a standing turn does not hold a heel up after the pivot',t=>{
  const avatar=createAvatar({height:()=>0,light:{uniforms:{}}});
  t.after(()=>avatar.dispose());
  for(let i=0;i<60;i++){
    avatar.update({elapsed:i/60,distance:0,x:0,z:0,base:0,yaw:Math.min(.5,i/40),speed:0,swim:0});
  }
  for(const {heel,ball} of avatar.soles){
    ok(Math.abs(heel.y)<.001);
    ok(Math.abs(ball.y)<.001);
  }
});

test('walking, stopping and restarting over compacted snow agree at 60 and 5 Hz',t=>{
  const origin=worldFrame(-49,-20.5),tread=createTread(origin.height,origin.seed);
  t.after(()=>tread.geometry.dispose());
  function travel(hz){
    const tracks=createTracks(origin,tread.height),loads=[],samples=[];
    const groundAt=(x,z)=>tread.height(x,z)-tracks.depthAt(x,z);
    const avatar=createAvatar({height:groundAt,light:{uniforms:{}}});
    const footLoads=createFootLoads({groundAt:tread.height,refresh:tracks.update,onLoad:load=>{
      tracks.onLoad(load);loads.push(load);
    }});
    const wake=createSurfaceWake({size:64,span:6});
    const runoff=createRunoff({groundAt,surfaceAt:()=>0,onImpact:wake.impact});
    t.after(()=>{avatar.dispose();tracks.dispose();runoff.dispose();});
    const simulate=createSwimmer({groundAt,avatar,footLoads,wake,runoff,
      upload:()=>{},close:()=>false,viewportHeight:()=>720});
    const previous=[];
    for(let i=0;i<=Math.round(4.6*hz);i++){
      const elapsed=i/hz,distance=1.75*(Math.min(elapsed,1.4)+Math.max(0,Math.min(elapsed-2.2,1.6)));
      const moving=elapsed<=1.4||elapsed>2.2&&elapsed<=3.8;
      simulate({elapsed,distance,z:-distance,pace:1.75,moving});
      tracks.update(0,-distance);
      for(const [j,{heel,ball}] of avatar.soles.entries()){
        const angle=Math.asin((heel.y-ball.y)/.175);
        if(hz===60&&i>0)ok(Math.abs(angle-previous[j])<.17,'ankle snapped at tick '+i);
        previous[j]=angle;
        if(i%(hz/5)===0)samples.push(heel.x,heel.y,heel.z,ball.x,ball.y,ball.z);
        if(elapsed===2.2||elapsed===4.6){
          for(const p of [heel,ball]){
            ok(tracks.depthAt(p.x,p.z)>.008,'sole missed its impression');
            ok(Math.abs(p.y-groundAt(p.x,p.z))<.005,'boot above or below packed snow');
          }
          ok(!avatar.settling);
        }
      }
    }
    // Compare the same world window, independent of the last screen redraw.
    tracks.update(0,0);
    return {samples,loads,atlas:Buffer.from(tracks.uniforms.prints.value.image.data.buffer)};
  }
  const a=travel(60),b=travel(5);
  equal(a.samples.length,b.samples.length);
  ok(a.samples.every((v,i)=>Math.abs(v-b.samples[i])<1e-7));
  equal(a.loads.length,b.loads.length);
  for(const [i,load] of a.loads.entries())for(const key of ['step','x','z','yaw','force','impulse'])
    ok(Math.abs(load[key]-b.loads[i][key])<1e-7,key);
  ok(a.atlas.equals(b.atlas));
});
