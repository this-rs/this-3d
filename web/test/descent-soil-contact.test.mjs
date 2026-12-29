import {test} from 'node:test';
import {equal,deepEqual,ok} from 'node:assert/strict';
import {worldFrame} from '../examples/descent/world.js';
import {footResponse} from '../examples/descent/foot-response.js';
import {createTracks} from '../examples/descent/tracks.js';
import {createTread} from '../examples/descent/tread.js';
import {createTrampling} from '../examples/descent/trampling.js';
import {stepTour} from '../examples/descent/step-tour.js';
import {gpuTour,tourRoute} from '../examples/descent/gpu-tour.js';

const step={x:0,z:0,side:1,yaw:0,roll:.5,force:860,vx:1.75,vz:0};
function bed(t,h,snapshot){
  const tracks=createTracks(worldFrame(),()=>h,{snapshot});
  t.after(tracks.dispose);
  tracks.update(0,0);
  return tracks;
}

for(const [h,type,limit] of [[.15,'sand',.037],[4,'loam',.014]]){
  test(type+' packs once per passage up to its porosity limit and preserves its sheared rim',t=>{
    const ground=bed(t,h);
    function press(id,force=860){
      equal(ground.onLoad({...step,step:id,force}).material,type);
      ground.update(0,0);
      return ground.depthAt(0,0);
    }
    const first=press(1);
    ok(first>0);
    equal(press(1),first);
    ok(press(2)>first);
    const rim=x=>Math.min(...Array.from({length:36},(_,i)=>ground.depthAt(x*(.035+i*.002),.05)));
    ok(rim(1)<rim(-1));
    for(let i=3;i<40;i++)ok(press(i)<=limit+1e-8);
    const restored=bed(t,h,ground.snapshot());
    for(const x of [-.08,-.06,-.025,0,.03,.06,.085])
      equal(ground.depthAt(x,.05),restored.depthAt(x,.05));
    equal(ground.depthAt(.4,0),0);
    const heavy=bed(t,h);
    heavy.onLoad({...step,step:1,force:1200});
    heavy.update(0,0);
    ok(heavy.depthAt(0,0)>first);
  });
}

test('the body and stones land on the displaced triangular support and share its normal',t=>{
  const tread=createTread(()=>3);
  t.after(()=>tread.geometry.dispose());
  const sink=(x,z)=>Math.max(0,.02-.6*Math.hypot(x,z));
  const unit=1/32,n=new Float32Array(3);
  const a=tread.contact(0,0,null,sink);
  const b=tread.contact(unit,0,null,sink);
  const c=tread.contact(unit,unit,null,sink);
  const y=tread.contact(.7*unit,.2*unit,n,sink);
  ok(Math.abs(y-(.3*a+.5*b+.2*c))<1e-10);
  ok(Math.abs((a-b)/unit-n[0]/n[1])<1e-6);
  ok(Math.abs((b-c)/unit-n[2]/n[1])<1e-6);
});

test('both soles settle before stone response, live turf stays pinned until unloading and a deck shields it',t=>{
  const tracks=bed(t,4),trampling=createTrampling();
  t.after(trampling.dispose);
  const soles=[-1,1].map(side=>({side,bank:0,slope:0,resting:true,
    heel:{x:3+.1*side,y:4,z:-.11},ball:{x:3+.1*side,y:4,z:.113}}));
  const loads=[];
  let deck;
  const response=footResponse({contact:()=>4,deck:()=>deck,groundAt:(x,z)=>4-tracks.depthAt(x,z),
    walkId:1,mass:90,tracks,trampling,pebbles:{onLoad(l){
      ok(l.groundAt(2.9,0)<4&&l.groundAt(3.1,0)<4);
      loads.push(l);
    }}});
  const update=(elapsed,support=1)=>{
    response.update({elapsed,support,x:3,z:0,grounded:true},soles,8);
    trampling.update(elapsed);
  };
  update(0);
  equal(loads.length,2);
  equal(loads[0].mass,98);
  equal(loads[0].material,'grass');
  const start=trampling.stats();
  for(let i=1;i<=360;i++)update(i/60);
  equal(trampling.stats().peak,start.peak);
  equal(trampling.stats().frames,start.frames);
  equal(tracks.count,2);
  response.reset();
  update(6.05);
  equal(tracks.count,2,'returning from orbit while standing must not deepen a print');
  update(6.1,0);
  update(12,0);
  equal(trampling.stats().active,0);
  deck=0;
  update(13);
  equal(loads.length,2);
  equal(tracks.count,2);
});

test('the four low lenses use identical fixed-step movement at 5 and 60 rendered frames/s',()=>{
  function exercise(hz){
    const calls=[];
    const view={camera:{fov:54},walkHeight:()=>3,simulate:p=>{calls.push([p.x,p.z,p.elapsed]);return {};},
      waiting:()=>false,draw:(progress,look)=>{equal(progress,1);ok(look.thirdPerson&&look.groundCamera);}};
    const route=tourRoute('#mesure-pas');
    const render=gpuTour(view,route);
    for(let i=0;i<=hz*route.duration;i++)render(i/hz);
    return calls;
  }
  for(const key of ['terre','herbe','sable','roche']){
    const advance=stepTour({walkHeight:()=>3,simulate:()=>({})},key);
    const a=advance(0).look,b=advance(advance.duration).look;
    ok(b.distance>1&&a.groundCamera===b.groundCamera);
  }
  // Sample each passage at the same tick, independent of how many
  // draws take place in the idle gap between lenses.
  const a=new Map(exercise(60).map(([x,z,t])=>[t,[x,z]]));
  for(const [x,z,t] of exercise(5))deepEqual([x,z],a.get(t));
});

test('each step pass follows the feet while zooming then holds its calibrated lens on the prints',()=>{
  const route=tourRoute('#mesure-pas');
  equal(route.duration,12);
  equal(route.phases.length,8);
  for(const fov of [54,78]){
    let waiting=true,frame;
    const view={camera:{fov},walkHeight:()=>3,simulate:()=>({}),waiting:()=>waiting,
      draw(progress,look){
        equal(progress,1);
        equal(look.weatherTime,0);
        ok(look.footContact&&look.thirdPerson);
        frame={...look,fov:view.camera.fov};
      }};
    const draw=gpuTour(view,route);
    equal(draw(0),undefined);
    equal(frame,undefined);
    waiting=false;
    for(const [i,key] of ['terre','sable','herbe','roche'].entries()){
      const pass=stepTour(view,key),base=i*3;
      const lens=pass(0).look.groundCamera;
      equal(draw(base),2*i);
      const start=frame;
      ok(start.fov>fov+15);
      equal(draw(base+.4),2*i);
      ok(frame.fov<start.fov&&frame.fov>fov);
      ok(frame.distance>start.distance+.4);
      const a=start.groundCamera,b=frame.groundCamera;
      ok(Math.hypot(a.x-b.x,a.z-b.z)>.4);
      equal(draw(base+pass.walkDuration-.01),2*i);
      ok(frame.fov>fov&&frame.fov<fov+.01);
      equal(draw(base+pass.walkDuration+.01),2*i+1);
      ok(Math.abs(frame.fov-fov)<1e-10);
      deepEqual(frame.groundCamera,lens);
      equal(draw(base+2.99),2*i+1);
      deepEqual(frame.groundCamera,lens);
    }
    equal(draw(route.duration),7);
  }
});

test('submerged soles compact the bed only under supported weight',t=>{
  function stand(support){
    const floor=()=>-.82,tracks=bed(t,floor());
    const soles=[-1,1].map(side=>({side,bank:0,slope:0,resting:true,
      heel:{x:.11*side,y:floor(),z:-.11},ball:{x:.11*side,y:floor(),z:.113}}));
    const deformed=[];
    const response=footResponse({mass:80,walkId:0,contact:floor,groundAt:floor,surfaceAt:()=>.04,
      onDeform(x,z){
        ok(tracks.depthAt(-.11,0)>0&&tracks.depthAt(.11,0)>0);
        deformed.push([x,z]);
      },tracks,trampling:{onLoad(){}},pebbles:{onLoad(){}}});
    const state={x:0,z:0,grounded:true,support,elapsed:0};
    response.update({...state,grounded:false},soles);
    response.update({...state,swimming:true},soles);
    response.update({...state,support:0},soles);
    equal(tracks.count,0);
    equal(deformed.length,0);
    response.update(state,soles);
    response.update({...state,elapsed:1/60},soles);
    deepEqual(deformed,[[-.11,0],[.11,0]]);
    equal(tracks.count,2);
    equal(tracks.last.saturated,true);
    equal(tracks.last.waterDepth,.86);
    equal(tracks.last.pressure,80*9.81*support/2/.017);
    return tracks.depthAt(.11,0);
  }
  const light=stand(.42);
  ok(light>0&&light<stand(.85));
});

test('saturated sand preserves the original rim through recentering, snowfall and reload',t=>{
  const tracks=bed(t,.028);
  const wet=tracks.onLoad({...step,step:1,waterLevel:.06});
  equal(wet.saturated,true);
  equal(tracks.onLoad({...step,step:1,waterLevel:-.06,roll:.91}).saturated,true);
  equal(tracks.onLoad({...step,step:2,x:.4,waterLevel:0}).saturated,false);
  tracks.update(0,0);
  const restored=bed(t,.028,JSON.parse(JSON.stringify(tracks.snapshot())));
  restored.update(56,0,.2);
  restored.update(0,0);
  for(const name of ['prints','farPrints']){
    const data=source=>source.uniforms[name].value.image.data;
    deepEqual(data(restored),data(tracks));
  }
  ok(restored.depthAt(0,0)>0);
  ok(restored.depthAt(-.064,.05)<0);
});
