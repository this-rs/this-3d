import nodeTest from 'node:test';
import {deepEqual, equal, ok, rejects, throws} from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createWorld} from '@this-rs/3d/world';
import {MODULE_API, createModuleHost} from '@this-rs/3d/modules';
import {MAX_MILLIS, MAX_READS, createSandboxedModuleHost} from '@this-rs/3d/module-sandbox';
import {CELL_FLAGS, openNodeCell} from '@this-rs/3d/module-sandbox/node';
import {yard} from '../support/world-tools-fixture.mjs';

// A cell that is never ended would hold its test up for ever: one that takes this long has failed.
const test=(name,run)=>nodeTest(name,{timeout:30_000},run);
const fresh=async t=>{const world=await createWorld(yard);t.after(()=>world.dispose());return world;};
const hosted=(t,world,options={})=>{const host=createSandboxedModuleHost(world,{open:openNodeCell,...options});t.after(()=>host.close());return host;};
const budget=(extra={})=>({commands:2,stateBytes:256,millis:1000,...extra});
const module=(id,requires,code,extra={})=>({api:MODULE_API,id,version:1,requires,budget:budget(extra.budget),code,...(extra.version?{version:extra.version}:{})});
const only=async(host,index=0)=>(await host.step()).modules[index];

test('a sandboxed module does what the same module does in the thread of the host, to the last bit',async t=>{
  // One body for the two: the sandboxed one awaits its reads.
  const body=wait=>`
    const self=${wait} view.pose('walker'), goal=${wait} view.pose('puck'), dx=goal.position[0]-self.position[0], dz=goal.position[2]-self.position[2], length=Math.hypot(dx,dz)||1;
    const under=${wait} view.raycast({origin:[self.position[0],5,self.position[2]],direction:[0,-1,0],maxDistance:9,targets:['actors','terrain']});
    const seen=${wait} view.observe.walker(), {mass}=${wait} view.rigidBodyKinematics('puck'), ghost=${wait} view.pose('nobody');
    return {state:{steps:(state?.steps??0)+1,far:length,under:under.id,seen:seen.visible.length,ghost:ghost===undefined},
      intents:[{actor:'walker',move:[dx/length,dz/length]}],wrenches:tick%7===0?[{body:'puck',force:[mass*60,0,mass*9]}]:[]};`;
  const requires=['pose','raycast','rigidBodyKinematics','observe:walker','intent:walker','wrench:puck'], grants={herder:requires};
  const near=await fresh(t), far=await fresh(t), inside=createModuleHost(near,{grants}), outside=hosted(t,far,{grants});
  inside.register({api:MODULE_API,id:'herder',version:1,requires,budget:budget(),tick:new Function('{tick,state,view}',body(''))});
  outside.register(module('herder',requires,'return {async tick({tick,state,view}){'+body('await')+'}};'));
  for(let i=0;i<120;i++){
    const one=inside.step(), two=await outside.step();
    deepEqual(two,one,'tick '+i);
    deepEqual(outside.state('herder'),inside.state('herder'));
  }
  deepEqual(far.checkpoint(),near.checkpoint());
  equal(inside.state('herder').state.steps,120);
  ok(near.pose('puck').position[0]>-1.4,'the puck was pushed');
  deepEqual(outside.cells,{started:1,ended:0});
});

test('a tick that is not answered in time is ended, whatever the module does, and the others are not held up',async t=>{
  const world=await fresh(t), host=hosted(t,world,{maxStrikes:5,grants:{stuck:['pose'],calm:[],endless:['pose']}});
  // Loops for ever at tick 2; waits for ever at tick 4; answers itself with promises for ever at tick 6.
  host.register(module('stuck',['pose'],`return {async tick({tick,state,view}){
    if(tick===2)for(;;);
    if(tick===4)await new Promise(()=>{});
    if(tick===6)for(;;)await null;
    return {state:{good:(state?.good??0)+1,at:tick}};}};`,{budget:{millis:250}}));
  host.register(module('calm',[],'return {tick:({state})=>({state:(state??0)+1})};'));
  const reasons={};
  for(let tick=0;tick<9;tick++){
    const started=performance.now(), {receipt,modules}=await host.step(), took=performance.now()-started;
    equal(receipt.tick,tick+1,'the world goes on');
    const [calm,stuck]=modules;
    equal(calm.status,'ok');
    if(stuck.status!=='ok'){reasons[tick]=stuck.reason;ok(took<1500,took+' ms');}
    // The last good state is what the module finds again, in a cell that never saw the loop.
    deepEqual(host.state('stuck').state,{good:tick+1-Object.keys(reasons).length,at:stuck.status==='ok'?tick:tick-1});
  }
  deepEqual(reasons,Object.fromEntries([2,4,6].map(tick=>[tick,'time budget exceeded: ended after 250 ms'])));
  equal(host.state('calm').state,9);
  deepEqual(host.cells,{started:5,ended:3});
  // The same loop in the thread of the host would never have given it back: that is what the other port says of itself.
});

test('memory, reads, messages and grants are bounded, and a fault ends the cell, not the host',async t=>{
  const world=await fresh(t), grants={greedy:['pose','intent:walker']}, faults={
    ['more than '+MAX_READS+' reads in a tick']:'for(;;)await view.pose("walker");',
    'a message out of bounds':'return {state:"x".repeat(200000)};',
    'a read it was not granted: step':'__send({kind:"read",run:__run_of(),call:1,name:"step",args:[]});await new Promise(()=>{});',
    'a read it was not granted: raycast':'__send({kind:"read",run:__run_of(),call:1,name:"raycast",args:[{}]});await new Promise(()=>{});',
    'a read it was not granted: observe':'__send({kind:"read",run:__run_of(),call:1,name:"observe",args:["walker"]});await new Promise(()=>{});',
    'a message that is not JSON':'__out.push("{");__send(1);await new Promise(()=>{});',
    'state exceeds 256 bytes':'return {state:"x".repeat(300)};',
    'command budget exceeded':'return {intents:Array(3).fill({actor:"walker",move:[0,0]})};',
    'intent for an actor it may not command: puck':'return {intents:[{actor:"puck",move:[0,0]}]};',
    'module: invalid tick output':'return {commit:true};',
    'boom':'throw new Error("boom");',
    'view.raycast is not a function':'await view.raycast({});',
    'Unknown world':'await view.pose(1).then(()=>{throw new Error("Unknown world");});'};
  for(const [reason,code] of Object.entries(faults)){
    const host=hosted(t,world,{grants,maxStrikes:1});
    // The module can reach the few lines that speak for it: they are on its side, and the host believes nothing they say.
    host.register(module('greedy',grants.greedy,'let current;const __run_of=()=>current;const listen=globalThis.JSON.parse;globalThis.JSON.parse=text=>{const read=listen(text);current=read.run??current;return read;};return {async tick({tick,view}){'+code+'}};',
      {budget:{commands:2,millis:1000}}),'kept');
    const report=await only(host);
    deepEqual([report.status,report.reason,report.suspended],['fault',reason,true]);
    deepEqual(host.state('greedy'),{id:'greedy',version:1,status:'suspended',strikes:1,state:'kept'});
    equal(host.cells.ended,1);
    host.close();
  }
  // Memory taken little by little, and more at once than there is: the process of the module dies of it, alone.
  const heap=process.memoryUsage().rss;
  for(const code of ['const held=[];for(;;)held.push(new Array(1e5).fill(held.length));','new Array(2e8).fill(1);','const held=[];for(;;)held.push("x".repeat(1e5)+held.length);']){
    const host=hosted(t,world,{grants,open:cell=>openNodeCell(cell,{heapMb:16})});
    // A machine that is busy takes its time to fill a heap and to give up on it.
    host.register(module('greedy',[],'return {tick(){'+code+'}};',{budget:{millis:MAX_MILLIS}}));
    equal((await only(host)).reason,'memory budget exceeded: more than 16 MB of heap',code);
  }
  ok(process.memoryUsage().rss<heap+64e6,'the host has not taken it');
  // Code that does not even start, and code that starts something else than a module.
  for(const [reason,code] of [[/could not be run: Unexpected token/,'return {'],[/could not be run: at load/,'throw new Error("at load")'],[/returns no tick function/,'return 3']]){
    const host=hosted(t,world,{grants});
    host.register(module('greedy',[],code));
    const report=await only(host);
    equal(report.status,'fault');ok(reason.test(report.reason),report.reason);
  }
});

test('nothing of the process is within reach: no require, no clock, no code from text, no memory outside the heap',async t=>{
  const world=await fresh(t), host=hosted(t,world,{grants:{prober:[]}});
  host.register(module('prober',[],`
    const names=['require','process','module','global','setTimeout','setInterval','queueMicrotask','fetch','WebSocket','Buffer','console','performance','ArrayBuffer','SharedArrayBuffer','Uint8Array','WebAssembly','Atomics','structuredClone'];
    const tried=work=>{try{return String(work());}catch(error){return error.name;}};
    return {tick:()=>({state:{found:names.filter(name=>typeof globalThis[name]!=='undefined'),
      code:tried(()=>Function('return 1')()),evaluated:tried(()=>(0,eval)('1')),made:tried(()=>(async()=>{}).constructor('return 1')()),
      up:tried(()=>globalThis.constructor.constructor('return process')().pid),again:tried(()=>{setTimeout=1;return typeof setTimeout;})}})};`,{budget:{stateBytes:1024}}));
  const report=await only(host);
  equal(report.status,'ok',report.reason);
  deepEqual(host.state('prober').state,{found:[],code:'EvalError',evaluated:'EvalError',made:'EvalError',up:'EvalError',again:'TypeError'});
  // Node does not promise that a context holds. Outside of it, in the same process, there is still nothing to take.
  const escaped=spawn(process.execPath,[...CELL_FLAGS,'-e',`
    const tried=work=>{try{return String(work());}catch(error){return error.code??error.name;}}, at=name=>process.getBuiltinModule('node:'+name);
    process.send([tried(()=>at('fs').readFileSync(process.execPath).length),tried(()=>at('fs').writeFileSync('/tmp/x','x')),tried(()=>at('child_process').execSync('id')),tried(()=>new (at('worker_threads').Worker)('1',{eval:true})),
      tried(()=>Function('return 1')()),Object.keys(process.env).length]);`],{env:{},stdio:['ignore','ignore','ignore','ipc']});
  const [found]=await once(escaped,'message');
  escaped.kill();
  deepEqual(found,['ERR_ACCESS_DENIED','ERR_ACCESS_DENIED','ERR_ACCESS_DENIED','ERR_ACCESS_DENIED','EvalError',0]);
});

test('a replacement is proven in a cell of its own; refused, the old one goes on; strikes suspend',async t=>{
  const world=await fresh(t), host=hosted(t,world,{grants:{counter:[]},maxStrikes:2});
  const counter=(version,code)=>module('counter',[],code,{version,budget:{millis:500}});
  host.register(counter(1,'return {tick:({state})=>({state:{n:state.n+1}})};'),{n:0});
  await host.step();
  const rolled=async replacement=>{
    host.stage(replacement);
    const {modules:[report]}=await host.step();
    return report;
  };
  // A migration that loops, one that is missing, a first tick that fails: the old version answers that same tick.
  const looped=await rolled(counter(2,'return {migrate(){for(;;);},tick:()=>({})};'));
  deepEqual([looped.status,looped.version,looped.reload],['ok',1,{outcome:'rolled-back',from:1,to:2,reason:'time budget exceeded: ended after 500 ms'}]);
  equal((await rolled(counter(2,'return {tick:()=>({})};'))).reload.reason,'no migration from version 1');
  equal((await rolled(counter(1,'return {tick(){throw new Error("not ready");}};'))).reload.reason,'not ready');
  deepEqual(host.state('counter'),{id:'counter',version:1,status:'ok',strikes:0,state:{n:4}});
  // One that holds: its migration and its first tick are this tick, and the old cell is ended.
  const committed=await rolled(counter(2,'return {migrate:(state,from)=>({count:state.n*10,from}),tick:({state})=>({state:{...state,count:state.count+1}})};'));
  deepEqual([committed.version,committed.reload],[2,{outcome:'committed',from:1,to:2}]);
  deepEqual(host.state('counter').state,{count:41,from:1});
  deepEqual(host.cells,{started:5,ended:4});
  // Faults in a row suspend it; it is then left alone until the host resumes it.
  host.stage(counter(3,'return {migrate:state=>state,tick:({tick,state})=>{if(tick>5&&tick<9)throw new Error("faulty");return {state};}};'));
  const statuses=[];
  for(let i=0;i<5;i++)statuses.push((await only(host)).status);
  deepEqual(statuses,['ok','fault','fault','suspended','suspended']);
  equal(host.state('counter').status,'suspended');
  host.resume('counter');
  equal((await only(host)).status,'ok');
});

test('the world is stepped once, by the host alone, and a batch it refuses leaves the modules as they were',async t=>{
  const world=await fresh(t), host=hosted(t,world,{grants:{pusher:['wrench:puck']}});
  host.register(module('pusher',['wrench:puck'],'return {tick:({state})=>({state:(state??0)+1,wrenches:[{body:"puck",force:[1,0,0]}]})};'));
  await host.step();
  // Two on the same body: the world refuses the batch, the module is not charged and its state is the one of before.
  await rejects(host.step([],{wrenches:[{body:'puck',atTick:1,force:[0,1,0]}]}),/Invalid or stale body wrench/);
  deepEqual([world.tick,host.state('pusher').state,host.state('pusher').strikes],[1,1,0]);
  // Someone else steps the world while the modules think: their answers are about a tick that is gone.
  const thinking=host.step();
  await rejects(host.step(),/already under way/);
  world.step();
  await rejects(thinking,/the world moved/);
  deepEqual([world.tick,host.state('pusher').state],[2,1]);
  equal((await host.step()).receipt.tick,3);
  host.close();
  await rejects(host.step(),/host closed/);
  equal(host.state('pusher').state,2);
  // What the host is told to run is checked before any of it runs.
  const other=hosted(t,world,{grants:{a:['pose']}});
  const wrong=[[{...module('a',[],'return {}'),tick(){}},/invalid definition/],[module('a',[],''),/invalid code/],[module('a',[],'x'.repeat(300000)),/invalid code/],[module('a',['raycast'],'return {}'),/not granted: raycast/],
    [{...module('a',[],'return {}'),budget:{commands:0,stateBytes:16}},/needs a time budget/],[{...module('a',[],'return {}'),api:'this.module/2'},/unsupported api/]];
  for(const [definition,message] of wrong)throws(()=>other.register(definition),message);
  throws(()=>createSandboxedModuleHost(world,{}),/invalid host options/);
  equal(other.cells.started,0);
});
