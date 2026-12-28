import {test} from 'node:test';
import {deepEqual,equal,ok,throws} from 'node:assert/strict';
import {flightPreparation} from '../examples/descent/flight-preparation.js';
import {stepZoom} from '../examples/descent/zoom.js';
import {flightClearance,route} from '../examples/descent/site.js';

function setup(){
  let callback,live,ready=false;
  const ran=[];
  const gl={
    SYNC_GPU_COMMANDS_COMPLETE:1,TIMEOUT_EXPIRED:2,ALREADY_SIGNALED:3,CONDITION_SATISFIED:4,WAIT_FAILED:5,
    status:2,lost:false,flushed:0,deleted:0,
    isContextLost(){return this.lost;},
    fenceSync(type,flags){
      equal(type,this.SYNC_GPU_COMMANDS_COMPLETE);
      equal(flags,0);
      equal(live,undefined);
      return live={};
    },
    clientWaitSync(sync,flags,timeout){
      ok(live);
      equal(sync,live);
      equal(flags,0);
      equal(timeout,0);
      return this.status;
    },
    deleteSync(sync){
      equal(sync,live);
      equal(this.lost,false);
      live=undefined;
      this.deleted++;
    },
    flush(){this.flushed++;},
  };
  const jobs=[
    {label:'program',before:1000,run(){ran.push(this.label);return {
      isReady:()=>ready,getUniforms(){ok(ready);gl.reflections=(gl.reflections??0)+1;},
    };}},
    {label:'upload',before:20,run(){ran.push(this.label);}},
  ];
  const prep=flightPreparation(gl,jobs,{
    request(fn){equal(callback,undefined);callback=fn;return 0;},
    cancel(handle){equal(handle,0);callback=undefined;},
  });
  const tick=()=>{const fn=callback;callback=undefined;fn?.();};
  return {gl,prep,jobs,ran,tick,scheduled:()=>!!callback,finishLink(){ready=true;}};
}

test('even a direct seek cannot submit two resources together or overtake a parallel shader link',()=>{
  const {gl,prep,ran,tick,scheduled,finishLink}=setup();
  prep.waiting(0);
  prep.waiting(0);
  equal(prep.waiting(1001),false);
  equal(prep.waiting(1000),true);
  equal(prep.waiting(10),true);
  tick();
  equal(prep.active,'program');
  equal(gl.flushed,1);
  tick();
  finishLink();
  tick();
  deepEqual(ran,['program']);
  gl.status=gl.CONDITION_SATISFIED;
  tick();
  equal(prep.active,'upload');
  equal(prep.waiting(900),false);
  equal(prep.waiting(10),true);
  deepEqual(ran,['program','upload']);
  equal(gl.flushed,2);
  gl.status=gl.ALREADY_SIGNALED;
  tick();
  equal(prep.waiting(0),false);
  equal(gl.deleted,2);
  equal(scheduled(),false);
  prep.waiting(0);
  equal(scheduled(),false);
});

test('a signalled GL fence alone cannot retire a parallel compilation',()=>{
  const {gl,prep,tick,ran,finishLink}=setup();
  prep.waiting(0);
  tick();
  gl.status=gl.ALREADY_SIGNALED;
  tick();
  tick();
  equal(gl.deleted,1);
  equal(gl.reflections,undefined);
  equal(prep.waiting(100),true);
  deepEqual(ran,['program']);
  finishLink();
  tick();
  equal(gl.reflections,1);
  deepEqual(ran,['program','upload']);
  prep.stop();
  equal(gl.deleted,2);
});

test('stop cancels the queued task and never deletes fences from a lost context',()=>{
  for(const mode of ['stop','lost','failed','null']){
    const {gl,prep,tick,ran,scheduled}=setup();
    if(mode==='null')gl.fenceSync=()=>null;
    prep.waiting(0);
    tick();
    if(mode==='lost')gl.lost=true;
    if(mode==='failed')gl.status=gl.WAIT_FAILED;
    if(mode==='stop')prep.stop();
    tick();
    equal(prep.waiting(1),false);
    equal(scheduled(),false);
    prep.stop();
    prep.waiting(0);
    equal(scheduled(),false);
    equal(gl.deleted,Number(mode==='stop'||mode==='failed'));
    equal(prep.active,mode==='lost'?'program':undefined);
    deepEqual(ran,['program']);
  }
});

test('a failed async link or introspection reaches the render loop and stops the queue',()=>{
  for(const phase of ['link','reflection']){
    const {prep,jobs,tick,gl,scheduled}=setup();
    const fail=()=>{throw Error('link error');};
    jobs[0].run=phase==='link'?fail:()=>({isReady:()=>true,getUniforms:fail});
    prep.waiting(0);
    tick();
    gl.status=gl.ALREADY_SIGNALED;
    tick();
    throws(()=>prep.waiting(0),/link error/);
    equal(scheduled(),false);
    equal(jobs.length,0);
  }
});

test('first use with real attachments gates both new links and the next frame',()=>{
  const {prep,tick,gl,ran}=setup();
  equal(prep.waiting(1500),false);
  prep.firstDraw();
  tick();
  deepEqual(ran,[]);
  equal(prep.waiting(1500),true);
  gl.status=gl.ALREADY_SIGNALED;
  equal(prep.waiting(1500),false);
  equal(gl.deleted,1);
  tick();
  deepEqual(ran,['program']);
  prep.stop();
  equal(gl.deleted,2);
});

test('a lost context never polls or deletes an invalid first-use fence',()=>{
  const {prep,tick,gl,ran}=setup();
  prep.firstDraw();
  gl.lost=true;
  gl.clientWaitSync=()=>{throw Error('invalid fence');};
  equal(prep.waiting(0),false);
  tick();
  equal(gl.deleted,0);
  deepEqual(ran,[]);
});

test('preparation and the actual trajectory use identical altitude for every landing',()=>{
  for(const landing of [-31,0,5000])for(let i=0;i<=200;i++){
    equal(flightClearance(i/200),route(i/200,landing).clearance);
  }
});

test('hovering over a site does not load the ground and reversing a zoom pauses preparation',()=>{
  const {gl,prep,ran,tick,scheduled,finishLink}=setup();
  equal(prep.waiting(13500000),false);
  equal(scheduled(),false);
  equal(prep.waiting(2000),false);
  tick();
  equal(prep.waiting(1),true);
  equal(prep.waiting(15000),false);
  gl.status=gl.CONDITION_SATISFIED;
  finishLink();
  tick();
  deepEqual(ran,['program']);
  equal(scheduled(),false);
  equal(prep.waiting(120),false);
  tick();
  deepEqual(ran,['program','upload']);
  prep.stop();
});

test('an announced zoom prepares only its destination without holding back the current view',()=>{
  const {gl,prep,ran,tick,scheduled,finishLink}=setup();
  equal(prep.waiting(15000,500),false);
  tick();
  deepEqual(ran,['program']);
  equal(prep.waiting(14000,500),false);
  gl.status=gl.CONDITION_SATISFIED;
  tick();
  deepEqual(ran,['program']);
  finishLink();
  tick();
  equal(scheduled(),false);
  equal(prep.waiting(14000,5),false);
  equal(scheduled(),true);
  // A reversal must retract even a job that is due on the next tick.
  equal(prep.waiting(15000),false);
  tick();
  deepEqual(ran,['program']);
  equal(scheduled(),false);
  equal(prep.waiting(14000,5),false);
  tick();
  deepEqual(ran,['program','upload']);
  equal(prep.waiting(5),true);
  tick();
  equal(prep.waiting(5),false);
});

test('a fast descent overlaps a bounded queue of GPU jobs with visible motion',()=>{
  const {gl,prep,jobs,ran,tick}=setup();
  // Synthetic flight. One completed fence per tick. The second group
  // needs more time than the usual three octaves of lead at full speed.
  jobs.length=0;
  for(const [before,count] of [[155000,11],[3150,20],[720,10],[7,4]]){
    for(let i=0;i<count;i++)jobs.push({before,run(){ran.push(this.before);}});
  }
  gl.status=gl.ALREADY_SIGNALED;
  const view={waiting(next,goal){
    return prep.waiting(flightClearance(next),flightClearance(goal));
  }};
  let progress=.21;
  const zoom={target:.88,time:0};
  for(let i=1;i<=120&&progress<zoom.target;i++){
    tick();
    const next=stepZoom(view,zoom,progress,i*1000/60,zoom.target,.5/2200);
    ok(next>progress);
    progress=next;
  }
  equal(progress,zoom.target);
  equal(ran.length,45);
  equal(gl.deleted,ran.length);
});
