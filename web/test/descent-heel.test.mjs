import {test} from 'node:test';
import {ok,equal} from 'node:assert/strict';
import {Vector3} from 'three';
import {buildRings} from '../presentation/planet-rings.js';
import {createAvatar} from '../examples/descent/avatar.js';
import {createTracks} from '../examples/descent/tracks.js';
import {createFootLoads} from '../examples/descent/foot-loads.js';
import {createSwimmer} from '../examples/descent/swimmer.js';
import {createSurfaceWake} from '../src/surface-wake.js';
import {createRunoff} from '../examples/descent/runoff.js';
import {createFooting} from '../examples/descent/footing.js';
import {createTread,treadSurface} from '../examples/descent/tread.js';
import {grid} from '../examples/descent/site.js';
import {worldFrame} from '../examples/descent/world.js';

function measuredLeg(avatar,side){
  const {mesh}=avatar,joints=mesh.material.uniforms.joints.value;
  const id=side>0?3:9,x=-side*.094;
  const point=(bone,x,y,z)=>new Vector3(x,y,z).applyMatrix4(joints[bone]).applyMatrix4(mesh.matrixWorld);
  const hip=point(id,x,.93,0),knee=point(id+1,x,.505,0),ankle=point(id+2,x,.08,0);
  ok(Math.abs(hip.distanceTo(knee)-.425)<1e-8);
  ok(Math.abs(ankle.distanceTo(knee)-.425)<1e-8);
  const bend=knee.clone().sub(hip).angleTo(ankle.clone().sub(knee));
  return {bend,foot:(x,y,z)=>point(id+2,x,y,z)};
}

test('both soles follow the full plane on a 40° bank in every orientation and outfit',t=>{
  const grade=Math.tan(40*Math.PI/180);
  const height=(x,z)=>2442+grade*x;
  const actor=createAvatar({height,light:{uniforms:{}}});
  t.after(()=>actor.dispose());
  for(const wetsuit of [false,true])for(let i=0;i<24;i++){
    actor.reset();
    actor.update({x:0,z:0,base:height(0,0),yaw:i*Math.PI/12,elapsed:0,distance:0,speed:0,swim:0,wetsuit});
    actor.mesh.updateMatrixWorld();
    for(const {heel,ball,side,resting} of actor.soles){
      ok(resting);
      const {foot,bend}=measuredLeg(actor,side);
      ok(bend>.20&&bend<1.6);
      for(const [z,p] of [[0,heel],[.175,ball]]){
        const x=-side*(wetsuit?.094:.102),pad=wetsuit?.0048:0;
        ok(foot(x,pad,z).distanceTo(p)<1e-8);
        // Check the edges of the visible sole too. Pitch alone leaves
        // one edge floating and the opposite edge buried on a traverse.
        for(const lateral of [-.035,0,.035]){
          const v=foot(x+lateral,pad,z);
          ok(Math.abs(v.y-height(v.x,v.z))<1e-7);
        }
      }
    }
  }
});

test('the downhill knee stays flexed through foot strikes, running and braking on a bank',t=>{
  const height=(x,z)=>12+x*Math.tan(40*Math.PI/180);
  const actor=createAvatar({height,light:{uniforms:{}}});
  t.after(()=>actor.dispose());
  for(const speed of [1.75,4.6])for(const yaw of [0,Math.PI/2,-Math.PI/2,Math.PI,-Math.PI/4]){
    actor.reset();
    let previous;
    for(let i=0;i<=150;i++){
      const elapsed=i/60,distance=Math.min(elapsed,1.8)*speed;
      const x=-distance*Math.sin(yaw),z=-distance*Math.cos(yaw),base=height(x,z);
      actor.update({x,z,base,yaw,elapsed,distance,speed:i>108?0:speed,swim:0,wetsuit:true});
      actor.mesh.updateMatrixWorld();
      const pelvis=actor.points[8].y-base;
      ok(pelvis>.60&&pelvis<.94);
      if(i)ok(Math.abs(pelvis-previous)<.10);
      previous=pelvis;
      for(const {heel,ball,side,fixed,resting} of actor.soles){
        const {bend}=measuredLeg(actor,side);
        ok(bend>.2&&bend<2.45);
        const rear=heel.y-height(heel.x,heel.z),front=ball.y-height(ball.x,ball.z);
        ok(Math.min(rear,front)>-.001);
        if(fixed)ok(Math.abs(Math.min(rear,front))<.001);
        if(i===150)ok(resting&&Math.max(Math.abs(rear),Math.abs(front))<.001);
      }
    }
  }
});

test('a planned stance at a ledge finds a bearing for the entire sole',t=>{
  const height=(x,z)=>x>.108||z<-.085?-Infinity:4;
  const actor=createAvatar({height,light:{uniforms:{}}});
  t.after(()=>actor.dispose());
  actor.update({x:0,z:0,base:4,yaw:0,elapsed:0,distance:0,speed:0,swim:0,wetsuit:true});
  for(const {heel,ball,resting} of actor.soles){
    ok(resting);
    for(const p of [heel,ball])ok(Math.abs(p.y-height(p.x,p.z))<1e-8);
  }
});

test('a half-turn on a steep bank repositions each foot on its own side',t=>{
  const height=(x,z)=>12-z*.84;
  const actor=createAvatar({height,light:{uniforms:{}}});
  t.after(()=>actor.dispose());
  for(let i=0;i<120;i++){
    const yaw=Math.min(Math.PI,i*8/60);
    actor.update({x:0,z:0,base:12,yaw,elapsed:i/60,distance:0,speed:0,swim:0,wetsuit:true});
  }
  ok(!actor.settling);
  for(const {heel,ball,side,resting} of actor.soles){
    ok(resting&&side*heel.x<-.05);
    for(const p of [heel,ball])ok(Math.abs(p.y-height(p.x,p.z))<1e-8);
  }
});

test('swinging toes clear the crest between takeoff and landing on the actual inlet bank',t=>{
  const origin=worldFrame(),shape={...grid,levels:9};
  const footing=createFooting(shape,buildRings({...shape,height:origin.height}));
  const {height}=treadSurface((x,z)=>footing(x,z,{level:0,blend:1}),origin.seed);
  const actor=createAvatar({height,light:{uniforms:{}}});
  t.after(()=>actor.dispose());
  const yaw=7*Math.PI/8,speed=4.6;
  for(let i=0;i<=72;i++){
    const elapsed=i/60,distance=elapsed*speed;
    const x=-49-distance*Math.sin(yaw),z=120-distance*Math.cos(yaw);
    actor.update({x,z,base:height(x,z),yaw,elapsed,distance,speed,swim:0,wetsuit:true});
    for(const {heel,ball} of actor.soles)for(const p of [heel,ball])ok(p.y-height(p.x,p.z)>-.002);
  }
});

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

test('wading loads submerged sand until flotation at either render rate',t=>{
  function cross(hz){
    const floor=(_,z)=>.16+.32*z;
    const tracks=createTracks(worldFrame(),floor);
    const groundAt=(x,z)=>floor(x,z)-tracks.depthAt(x,z);
    const avatar=createAvatar({height:groundAt,light:{uniforms:{}}});
    const wake=createSurfaceWake({size:64,span:6});
    const runoff=createRunoff({groundAt,surfaceAt:()=>0,onImpact:wake.impact});
    t.after(()=>{avatar.dispose();tracks.dispose();runoff.dispose();});
    const feet=new Set();
    const footLoads=createFootLoads({groundAt:floor,refresh:tracks.update,onLoad(load){
      const bearing=tracks.onLoad(load);
      if(bearing.saturated&&bearing.depth>0)feet.add(load.side);
    }});
    const simulate=createSwimmer({groundAt,avatar,footLoads,wake,runoff,
      upload:()=>{},close:()=>false,viewportHeight:()=>720});
    let afloat;
    for(let i=0;i<=6*hz;i++){
      const elapsed=i/hz,distance=1.2*elapsed;
      const state=simulate({elapsed,distance,z:-distance,pace:1.2,moving:true,wetsuit:true});
      tracks.update(0,-distance);
      if(elapsed>=5){
        ok(state.swimming);
        afloat??=tracks.count;
        equal(tracks.count,afloat);
      }
    }
    equal(feet.size,2);
    ok(tracks.last.waterDepth>.45);
    equal(tracks.last.material,'sand');
    tracks.update(0,-2);
    return Buffer.from(tracks.uniforms.prints.value.image.data.buffer);
  }
  ok(cross(60).equals(cross(5)));
});
