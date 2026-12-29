import {test} from 'node:test';
import {sceneStart} from '../examples/descent/scene-start.js';
import {deepEqual,equal,ok,throws} from 'node:assert/strict';
import {createGpuCadence} from '../examples/descent/gpu-cadence.js';

const empty={frames:0,fps:null,p95MS:null};
function context(){
  const live=new Set();
  return {
    SYNC_GPU_COMMANDS_COMPLETE:1,TIMEOUT_EXPIRED:2,ALREADY_SIGNALED:3,CONDITION_SATISFIED:4,WAIT_FAILED:5,
    live,canvas:new EventTarget(),lost:false,issued:0,ready:0,checks:0,
    isContextLost(){return this.lost;},
    fenceSync(condition,flags){
      equal(condition,this.SYNC_GPU_COMMANDS_COMPLETE);
      equal(flags,0);
      const sync={index:++this.issued};
      live.add(sync);
      return sync;
    },
    clientWaitSync(sync,flags,timeout){
      equal(flags,0);
      equal(timeout,0);
      ok(live.has(sync));
      this.checks++;
      if(sync.index>this.ready)return this.TIMEOUT_EXPIRED;
      return sync.index%2?this.ALREADY_SIGNALED:this.CONDITION_SATISFIED;
    },
    deleteSync(sync){ok(live.delete(sync));},
  };
}

test('only completed scene draws count, without a 60 Hz reporting cap',()=>{
  const gl=context(),meter=createGpuCadence(gl);
  meter.submit(0,'sky');
  for(let i=1;i<=151;i++){
    gl.ready=i;
    equal(meter.poll(i*8),1);
    meter.submit(i*8,'sky');
  }
  deepEqual(meter.snapshot('sky'),{frames:125,fps:125,p95MS:8});
  deepEqual(meter.snapshot('lake'),empty);
  meter.submit(1216,'lake');
  deepEqual(meter.snapshot('lake'),empty);
  equal(gl.live.size,1);
  meter.dispose();
  meter.dispose();
  meter.submit(1232,'lake');
  equal(meter.poll(1248),0);
  equal(gl.live.size,0);
  deepEqual(meter.snapshot(),empty);
});

test('stop at the first unsignalled fence, include waits and never time a batch as a burst',()=>{
  const gl=context(),meter=createGpuCadence(gl);
  for(let i=0;i<5;i++)meter.submit(i*20,'ground');
  equal(meter.poll(95),0);
  equal(gl.checks,1);
  deepEqual(meter.snapshot(),empty);
  gl.ready=1;
  equal(meter.poll(100),1);
  deepEqual(meter.snapshot(),empty);
  gl.ready=5;
  equal(meter.poll(110),4);
  deepEqual(meter.snapshot(),{frames:4,fps:50,p95MS:10});
  meter.submit(110,'ground');
  equal(meter.poll(260),0);
  deepEqual(meter.snapshot(),{frames:4,fps:25,p95MS:10});
  meter.poll(1700);
  deepEqual(meter.snapshot(),empty);
  equal(gl.live.size,0);
});

test('P95 uses observed completion gaps, not the time between calls submitting the work',()=>{
  const gl=context(),meter=createGpuCadence(gl);
  let now=0;
  for(const gap of [10,...Array(18).fill(10),30,50]){
    meter.submit(now,'lake');
    // Poll in between without completing any new work.
    equal(meter.poll(now+5),0);
    gl.ready++;
    now+=gap;
    meter.poll(now);
  }
  const stats=meter.snapshot();
  equal(stats.frames,20);
  equal(stats.p95MS,30);
  equal(stats.fps,20000/260);
  meter.dispose();
});

test('reset and context restoration cannot resurrect old completions',()=>{
  const gl=context(),meter=createGpuCadence(gl);
  meter.submit(0,'water');
  meter.reset();
  equal(gl.live.size,0);
  meter.submit(10,'water');
  gl.ready=2;
  meter.poll(20);
  meter.submit(20,'water');
  gl.lost=true;
  gl.live.clear();
  gl.canvas.dispatchEvent(new Event('webglcontextlost'));
  meter.submit(30,'water');
  gl.lost=false;
  gl.ready=4;
  meter.submit(40,'water');
  equal(meter.poll(50),1);
  deepEqual(meter.snapshot(),empty);
  meter.submit(50,'water');
  gl.ready=5;
  meter.poll(60);
  deepEqual(meter.snapshot(),{frames:1,fps:100,p95MS:10});
  meter.submit(40,'water');
  deepEqual(meter.snapshot(),empty);
  meter.dispose();
});

test('unavailable, failed and overloaded sampling never supplies a fallback frame rate',()=>{
  const absent=createGpuCadence(null);
  absent.submit(0,'sky');
  equal(absent.poll(10),0);
  deepEqual(absent.snapshot(),empty);
  absent.dispose();
  const gl=context(),meter=createGpuCadence(gl);
  for(let i=0;i<100;i++){
    meter.poll(i*10);
    equal(meter.busy(),false); // Measurement alone never gates a draw.
    meter.submit(i*10,'sky');
    ok(gl.live.size<=32);
  }
  deepEqual(meter.snapshot(),empty);
  gl.clientWaitSync=()=>gl.WAIT_FAILED;
  equal(meter.poll(1000),0);
  equal(gl.live.size,0);
  gl.fenceSync=()=>null;
  meter.submit(1100,'sky');
  deepEqual(meter.snapshot(),empty);
});

test('a full draw queue survives slow frames and never treats expiry as GPU progress',()=>{
  const gl=context(),meter=createGpuCadence(gl,{maxPending:2});
  equal(meter.confirmed(),undefined);
  equal(meter.submit(0,'flight',1),true);
  equal(meter.busy(),false);
  equal(meter.submit(8,'flight',2),true);
  equal(meter.busy(),true);
  for(const time of [16,1009,2050]){
    equal(meter.poll(time),0);
    equal(meter.busy(),true);
    equal(meter.submit(time,'flight',3),false);
    equal(gl.live.size,2);
  }
  equal(gl.issued,2);
  gl.ready=1;
  equal(meter.poll(2060),1);
  equal(meter.confirmed(),1);
  equal(meter.busy(),false);
  meter.submit(2060,'flight',3);
  gl.ready=2;
  meter.poll(2070);
  equal(meter.confirmed(),2);
  gl.ready=3;
  meter.poll(2080);
  deepEqual(meter.snapshot(),empty); // Only draw 3 belongs to this window.
  meter.submit(2080,'flight',4);
  gl.ready=4;
  meter.poll(2100);
  deepEqual(meter.snapshot(),{frames:1,fps:50,p95MS:20});
  meter.dispose();
});

test('phase changes retain fences, but neither an old phase nor a resize pollutes the next sample',()=>{
  const gl=context(),meter=createGpuCadence(gl,{maxPending:2});
  const marker={scene:'globe',height:1e6};
  meter.submit(0,'globe',marker);
  meter.submit(8,'flight',2);
  equal(meter.busy(),true);
  gl.ready=1;
  equal(meter.poll(16),1);
  equal(meter.confirmed(),marker);
  meter.submit(16,'globe',3);
  equal(meter.busy(),true);
  gl.ready=2;
  equal(meter.poll(24),1);
  equal(meter.confirmed(),2);
  gl.ready=3;
  meter.poll(32);
  deepEqual(meter.snapshot(),empty);
  meter.submit(32,'globe',4);
  gl.ready=4;
  meter.poll(40);
  deepEqual(meter.snapshot(),{frames:1,fps:62.5,p95MS:8});
  meter.submit(40,'globe',5);
  meter.reset();
  meter.submit(48,'globe',6);
  equal(meter.busy(),true);
  gl.ready=6;
  equal(meter.poll(56),2);
  equal(meter.confirmed(),6);
  deepEqual(meter.snapshot(),empty);
  meter.dispose();
});

test('only a new GPU completion permits overlapping draws after each restoration',()=>{
  const gl=context(),meter=createGpuCadence(gl,{maxPending:2});
  equal(meter.ready,false);
  for(let i=0;i<3;i++){
    const marker={context:i};
    equal(meter.submit(i*100,'flight',marker),true);
    equal(meter.poll(i*100+10),0);
    equal(meter.pending,1);
    equal(meter.ready,false);
    gl.ready=gl.issued;
    equal(meter.poll(i*100+20),1);
    equal(meter.ready,true);
    meter.reset();
    equal(meter.ready,true);
    meter.submit(i*100+30,'ground',{context:i,abandoned:true});
    gl.lost=true;
    gl.live.clear();
    if(i===1){
      equal(meter.poll(i*100+40),0); // Loss detected before the event.
      equal(meter.ready,false);
    }
    gl.canvas.dispatchEvent(new Event('webglcontextlost'));
    gl.lost=false;
    gl.canvas.dispatchEvent(new Event('webglcontextrestored'));
    equal(meter.confirmed(),marker); // Last good image survives for the diagnostic.
    equal(meter.pending,0);
    equal(meter.ready,false);
    deepEqual(meter.snapshot(),empty);
  }
  meter.dispose();
});

test('an invalid fence revokes readiness even when draws carry no diagnostic marker',()=>{
  const gl=context(),meter=createGpuCadence(gl,{maxPending:2});
  meter.submit(0,'sky');
  gl.ready=1;
  equal(meter.poll(10),1);
  equal(meter.ready,true);
  gl.fenceSync=()=>null;
  equal(meter.submit(20,'sky'),false);
  equal(meter.ready,false);
  meter.dispose();
});

test('failed waits, context loss and shutdown unblock the player without confirming abandoned work',()=>{
  const gl=context(),meter=createGpuCadence(gl,{maxPending:2});
  meter.submit(0,'flight',1);
  meter.submit(8,'flight',2);
  gl.ready=1;
  meter.poll(16);
  const wait=gl.clientWaitSync;
  meter.submit(16,'flight',3);
  gl.clientWaitSync=()=>gl.WAIT_FAILED;
  equal(meter.poll(24),0);
  equal(gl.live.size,0);
  equal(meter.busy(),false);
  equal(meter.confirmed(),1);
  equal(meter.ready,false);
  gl.clientWaitSync=wait;
  meter.submit(32,'flight',4);
  meter.submit(40,'flight',5);
  gl.lost=true;
  gl.live.clear();
  equal(meter.poll(48),0); // The event can arrive later than the loss.
  equal(meter.busy(),false);
  equal(meter.confirmed(),1);
  gl.canvas.dispatchEvent(new Event('webglcontextlost'));
  equal(meter.confirmed(),1);
  deepEqual(meter.snapshot(),empty);
  gl.lost=false;
  meter.submit(64,'flight',6);
  meter.dispose();
  meter.dispose();
  equal(gl.live.size,0);
  equal(meter.submit(72,'flight',7),false);
  equal(meter.busy(),false);
  throws(()=>createGpuCadence(gl,{maxPending:0}),RangeError);
});

test('a late completion belongs to the previous scene and gaps count over the whole tour',async()=>{
  const {tourMeter}=await import('../examples/descent/gpu-tour.js');
  const gl=context(),meter=tourMeter(gl);
  for(const [i,t] of [0,20,40,60,80,100,1100,1120,1140].entries()){
    gl.ready=i;
    meter.poll(t);
    meter.submit(t,i<3?0:i<6?1:2);
  }
  gl.ready=9;
  equal(meter.poll(1160),true);
  const [orbit,down,walk,swim]=meter.report();
  equal(orbit.fps,50);
  equal(down.p95MS,1000);
  equal(down.fps,3000/1040);
  equal(down.peakMS,1000);
  equal(walk.fps,50);
  equal(swim,null);
  meter.dispose();
  equal(gl.live.size,0);
});

test('benchmark caps unfinished GPU submissions across the transition into flight',async()=>{
  const {tourMeter}=await import('../examples/descent/gpu-tour.js');
  const gl=context(),meter=tourMeter(gl);
  equal(meter.busy(),false);
  meter.submit(0,0);
  meter.submit(16,1);
  equal(meter.busy(),true);
  gl.ready=1;
  equal(meter.poll(32),false);
  equal(meter.busy(),false);
  meter.submit(32,1);
  equal(meter.busy(),true);
  gl.ready=3;
  equal(meter.poll(48),true);
  equal(meter.busy(),false);
  meter.dispose();
});

test('foliage tours pan around the real player poses with identical timing and fixed weather',async()=>{
  const {gpuTour,tourRoute}=await import('../examples/descent/gpu-tour.js');
  const {sceneStart}=await import('../examples/descent/scene-start.js');
  const normal=tourRoute('#mesure');
  deepEqual(normal.phases,['Globe','Descente','Marche','Nage']);
  equal(normal.duration,27);
  for(const hash of ['#mesure-','#mesure-ailleurs','#feuilles','#sol=0,0','#vol=4,122,0.82','#mesure-feuilles=1'])
    equal(tourRoute(hash),undefined);
  for(const [id,title] of [['feuilles','Feuilles'],['nervures','Nervures'],['aiguilles','Aiguilles'],['epicea','Épicéa']]){
    const route=tourRoute('#mesure-'+id),pose=sceneStart('#'+id);
    equal(route.scene,'#'+id);
    equal(route.duration,10);
    deepEqual(route.phases,[title]);
    let preparing=true,planned,drawn;
    const run=gpuTour({
      waiting(progress,goal,look){
        equal(progress,1);
        equal(goal,1);
        planned=look;
        return preparing;
      },
      draw(progress,look){
        equal(progress,1);
        equal(look,planned);
        drawn=look;
      },
    },route);
    equal(run(0),undefined);
    equal(drawn,undefined);
    preparing=false;
    for(const time of [0,.625,1.25,3.75,5,6.25,10,10.05]){
      equal(run(time),0);
      equal(drawn.x,pose.x);
      equal(drawn.z,pose.z);
      equal(drawn.observer,'human');
      equal(drawn.time,Math.min(time,10));
      equal(drawn.weatherTime,0);
      const side=time===1.25||time===6.25?1:time===3.75?-1:time===.625?Math.SQRT1_2:0;
      ok(Math.abs(drawn.yaw-pose.yaw-side*.14)<1e-10);
      ok(Math.abs(drawn.pitch-pose.pitch-(time===.625?.04:0))<1e-10);
    }
  }
});

test('weather tours hold the source steady but animate the precipitation on both sweeps',async()=>{
  const {gpuTour,tourRoute}=await import('../examples/descent/gpu-tour.js');
  for(const [name,epoch,hour,day] of [['pluie',96360,12,80],['neige',1500,12.8,355],['grele',96480,12,80]]){
    const route=tourRoute('#mesure-'+name);
    deepEqual([route.epoch,route.hour,route.day],[epoch,hour,day]);
    const frames=[];
    const run=gpuTour({waiting:()=>false,draw:(_,look)=>frames.push(look)},route);
    run(.5);run(5.5);
    deepEqual(frames.map(f=>[f.weatherTime,f.fallTime]),[[epoch,.5],[epoch,5.5]]);
    equal(frames[0].yaw,frames[1].yaw);
    equal(!!frames[0].thirdPerson,name==='neige');
  }
});

test('backlit pine tour holds the walker at the valley spawn and sweeps the same ridge twice',async()=>{
  const {gpuTour,tourRoute}=await import('../examples/descent/gpu-tour.js');
  const route=tourRoute('#mesure-contrejour');
  equal(route.scene,'#contrejour');
  equal(route.duration,10);
  let pose;
  const run=gpuTour({spawn:{x:1.25,z:-.5},waiting:()=>false,draw(p,look){equal(p,1);pose=look;}},route);
  for(const time of [0,1.25,5,6.25,10]){
    equal(run(time),0);
    deepEqual([pose.x,pose.z,pose.heading,pose.thirdPerson,pose.detail,pose.weatherTime],
      [1.25,-.5,1.403,true,false,0]);
    ok(Math.abs(pose.yaw-(time%5?1.543:1.403))<1e-8);
  }
});

test('beach tour prepares the hiker and repeats a smooth five-second camera sweep twice',async()=>{
  const {gpuTour,tourRoute}=await import('../examples/descent/gpu-tour.js');
  const {sceneStart}=await import('../examples/descent/scene-start.js');
  const route=tourRoute('#mesure-plage'),pose=sceneStart('#plage');
  deepEqual(route,{scene:'#plage',duration:10,phases:['Plage']});
  equal(tourRoute('#plage'),undefined);
  let planned,drawn;
  const run=gpuTour({
    waiting(progress,goal,look){
      deepEqual([progress,goal,look.thirdPerson,look.heading,look.wetsuit],[1,1,true,pose.heading,false]);
      const preparing=!planned;
      planned=look;
      return preparing;
    },
    draw(progress,look){
      equal(progress,1);
      equal(look,planned);
      drawn=look;
    },
  },route);
  equal(run(0),undefined);
  equal(drawn,undefined);
  equal(planned.detail,.5);
  for(const t of [0,.625,1.25,2.5,3.75,5,6.25,7.5,8.75,10,10.1]){
    equal(run(t),0);
    const time=Math.min(10,t),angle=2*Math.PI*time/5;
    deepEqual([drawn.x,drawn.z,drawn.time,drawn.elapsed,drawn.weatherTime,drawn.observer],
      [pose.x,pose.z,time,time,0,'human']);
    ok(Math.abs(drawn.detail-(.5-.35*Math.sin(angle)))<1e-10);
    ok(Math.abs(drawn.yaw-(pose.yaw+.14*Math.sin(angle)))<1e-10);
    ok(Math.abs(drawn.pitch-(pose.pitch+.04*Math.sin(2*angle)))<1e-10);
  }
  equal(drawn.detail,pose.detail);
});

test('one foliage result includes the last queue wait and the observed P95 over the full ten seconds',async()=>{
  const {tourMeter,tourRoute}=await import('../examples/descent/gpu-tour.js');
  const gl=context(),meter=tourMeter(gl,tourRoute('#mesure-aiguilles'));
  for(let i=0;i<500;i++){
    gl.ready=i;
    meter.poll(i*20);
    meter.submit(i*20,0);
  }
  deepEqual(meter.report(),[null]);
  gl.ready=500;
  equal(meter.poll(10080),true);
  deepEqual(meter.report(),[{frames:500,elapsedMS:10080,fps:500000/10080,p95MS:20,peakMS:100}]);
  meter.dispose();
  equal(gl.live.size,0);
});

test('two first frames confirmed together count towards throughput but supply no gap',async()=>{
  const {tourMeter,tourRoute}=await import('../examples/descent/gpu-tour.js');
  const gl=context(),meter=tourMeter(gl,tourRoute('#mesure-feuilles'));
  meter.submit(0,0);
  meter.poll(16);
  meter.submit(16,0);
  gl.ready=2;
  equal(meter.poll(48),true);
  deepEqual(meter.report(),[null]);
  meter.submit(48,0);
  gl.ready=3;
  equal(meter.poll(64),true);
  deepEqual(meter.report(),[{frames:3,elapsedMS:64,fps:3000/64,p95MS:16,peakMS:48}]);
  meter.dispose();
});

test('islet tour repeats the flight and lateral sweep with a fixed sun and live waves',async()=>{
  const {gpuTour,tourRoute}=await import('../examples/descent/gpu-tour.js');
  const {sceneStart}=await import('../examples/descent/scene-start.js');
  const {flightClearance,route}=await import('../examples/descent/site.js');
  const tour=tourRoute('#mesure-ilot'),pose=sceneStart('#ilot');
  deepEqual(tour,{scene:'#ilot',phases:['Îlot'],duration:10,hour:12,day:80,epoch:96480});
  equal(tourRoute('#ilot'),undefined);
  let planned,drawn;
  const run=gpuTour({
    waiting(progress,goal,look){
      equal(progress,goal);
      const pending=!planned;
      planned={progress,look};
      return pending;
    },
    draw(progress,look){
      equal(progress,planned.progress);
      equal(look,planned.look);
      drawn=planned;
    },
  },tour);
  equal(run(0),undefined);
  equal(drawn,undefined);
  const frames=[];
  for(let i=0;i<=80;i++){
    const t=i/8;
    equal(run(t),0);
    const {progress,look}=drawn;
    const {time,elapsed,fallTime,weatherTime,...camera}=look;
    deepEqual([time,elapsed,fallTime,weatherTime],[t,t,t,96480]);
    deepEqual([camera.x,camera.thirdPerson,camera.heading,camera.observer],[pose.x,true,pose.yaw,'human']);
    ok(Math.abs(route(progress).pitch+camera.pitch)<.2);
    if(i>=40)deepEqual({progress,camera},frames[i-40]);
    frames.push({progress,camera});
  }
  equal(frames[0].progress,1);
  deepEqual([frames[0].camera.z,frames[0].camera.yaw,frames[0].camera.pitch],[pose.z,pose.yaw,pose.pitch]);
  ok(flightClearance(frames[20].progress)>10);
  equal(frames[10].camera.z,pose.z);
  ok(frames[16].camera.z>pose.z&&frames[24].camera.z<pose.z);
  ok(frames[10].camera.yaw>pose.yaw&&frames[30].camera.yaw<pose.yaw);
  const last=drawn;
  run(10.1);
  deepEqual(drawn,last);
});

test('surface tours measure two complete pullbacks with the same eye and illumination',async()=>{
  const {gpuTour,tourRoute}=await import('../examples/descent/gpu-tour.js');
  for(const [id,third,hour,day] of [['paroi',true,13,355],['poudre',true,12.8,355],
      ['pont',false,8.2,80],['sable',false,12,80]]){
    const route=tourRoute('#mesure-'+id);
    deepEqual([route.hour,route.day,route.epoch],[hour,day,0]);
    const frames=[];
    const run=gpuTour({spawn:{x:1.5,z:-2},waiting:()=>false,draw:(p,look)=>frames.push([p,look])},route);
    for(const time of [0,2.5,5,7.5,10])run(time);
    for(const [i,[p,look]] of frames.entries()){
      ok(Math.abs(p-(i%2?.82:1))<1e-8);
      equal(!!look.thirdPerson,third);
      if(third)deepEqual([look.x,look.z],[1.5,-2]);
      equal(look.pitch,frames[0][1].pitch);
      equal(look.time,i*2.5);
      equal(look.weatherTime,0);
    }
  }
});

test('step measurements charge a delayed transition and count long confirmation gaps once per batch',async()=>{
  const {tourMeter,tourRoute}=await import('../examples/descent/gpu-tour.js');
  const gl=context(),meter=tourMeter(gl,tourRoute('#mesure-pas'));
  meter.submit(0,0);
  gl.ready=1;
  meter.poll(16);
  meter.submit(16,0);
  gl.ready=2;
  meter.poll(32);
  meter.submit(100,1,32);
  meter.submit(116,1);
  gl.ready=4;
  meter.poll(132);
  meter.submit(132,1);
  gl.ready=5;
  meter.poll(148);
  meter.submit(148,1);
  gl.ready=6;
  meter.poll(180);
  const [zoom,prints,unstarted]=meter.report();
  equal(zoom.slow,0);
  equal(prints.slow,2);
  equal(prints.peakMS,100);
  equal(prints.fps,4000/148);
  equal(prints.p95MS,100);
  equal(unstarted,null);
  meter.dispose();
  equal(gl.live.size,0);
});

test('forest edge zoom crosses 121 m twice on the normal flight with destination prefetch',async()=>{
  const {gpuTour,tourRoute}=await import('../examples/descent/gpu-tour.js');
  const {flightClearance}=await import('../examples/descent/site.js');
  const route=tourRoute('#mesure-lisiere');
  deepEqual([route.duration,route.day,route.hour,route.epoch],[10,80,12,0]);
  const frames=[];
  let blocked=true,requested;
  const draw=gpuTour({
    waiting(p,goal,look){requested={p,goal,look};return blocked;},
    draw(p,look){
      equal(p,requested.p);
      equal(look,requested.look);
      equal(requested.goal,look.time<5?.84:.68);
      deepEqual([look.x,look.z,look.yaw,look.pitch,look.weatherTime],[0,0,0,0,0]);
      frames.push(p);
    },
  },route);
  equal(draw(0),undefined);
  equal(frames.length,0);
  blocked=false;
  for(let i=0;i<=600;i++){
    equal(draw(i/60),i<300?0:1);
    if(i>0)ok(i<=300?frames[i]>frames[i-1]:frames[i]<frames[i-1]);
  }
  for(const [i,p] of [[0,.68],[300,.84],[600,.68]])ok(Math.abs(frames[i]-p)<1e-10);
  for(const start of [0,300]){
    ok(frames.slice(start,start+300).some(p=>Math.abs(flightClearance(p)-121)<1));
  }
});

test('the approach bookmark does not replace the walking view of the forest edge',()=>{
  equal(sceneStart('#lisiere').progress,1);
  equal(sceneStart('#approche-lisiere').progress,.705);
});

test('shore GPU run follows the interactive gait through entry and inspects a real support',async()=>{
  const {gpuTour,tourRoute}=await import('../examples/descent/gpu-tour.js');
  const {stepSite,stepTour}=await import('../examples/descent/step-tour.js');
  const route=tourRoute('#mesure-rive');
  deepEqual([route.duration,route.day,route.hour,route.epoch],[6,80,12,0]);
  const frames=[],steps=[];
  const view={
    tracks:{},walkHeight:(x,z)=>.39*(44.7+z),
    waiting:()=>false,draw(p,look){equal(p,1);frames.push(look);},
    simulate(p){
      if(p.z< -46.6)view.tracks.last={saturated:true,x:.1,z:-46.8};
      steps.push(p.elapsed);
      return {};
    },
  };
  const measure=gpuTour(view,route);
  equal(measure(0),0);
  equal(measure(.8),0);
  ok(frames.at(-1).pace>4.4);
  equal(measure(route.duration),1);
  equal(steps.length,361);
  const end=frames.at(-1);
  ok(end.thirdPerson&&end.footContact&&end.z< -48.4);
  ok(Math.abs(end.groundCamera.x-.37)<1e-8&&end.groundCamera.elevation<0);
  equal(stepSite('#course-eau'),'course-eau');
  const slow=stepTour(view,stepSite('#marche-eau'));
  const {look}=slow(.8);
  ok(look.z>frames[1].z+2&&look.pace<1.8);
  throws(()=>slow(.2),RangeError);
});
