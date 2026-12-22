import test from 'node:test';
import {deepEqual, equal, ok, rejects, throws} from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createWorld} from '@this-rs/3d/world';
import {createWorldInspector} from '@this-rs/3d/world-inspect';
import {createGpuTimer, readHeap, watchWasmMemory} from '@this-rs/3d/world-profile';
import {yard, walk} from '../support/world-tools-fixture.mjs';

const made=async(t,document,options)=>{const world=await createWorld(document,options);t.after(()=>world.dispose());return world;};
const PARTS=['admit','actors','solve','settle','sense','report'];
const half=(x,y,z)=>({kind:'box',halfExtents:[x,y,z]}), box=(x,y,z)=>({kind:'box',width:2*x,height:2*y,depth:2*z});

test('the breakdown of a step has one reading at each boundary, and its parts are the whole',async t=>{
  // A clock the test drives: it moves by a power of two at each look, so that every part says between which looks it was taken.
  let looks=0, at=0;
  const world=await made(t,yard,{profile:()=>{at+=2**looks++;return at;}});
  equal(world.profile(),null);equal(looks,0);
  world.step(walk(world));
  const told=world.profile();
  deepEqual(Object.keys(told),['tick','total',...PARTS,'backend']);
  deepEqual(PARTS.map(part=>told[part]),[2,4,8,16,32,64]);
  deepEqual([told.tick,told.total,looks],[1,126,7]);
  ok(Object.values(told.backend).every(Number.isFinite),JSON.stringify(told.backend));
  // A step the world refuses is not one: the last breakdown stands.
  throws(()=>world.step([{actor:'nobody',move:[0,0],observedAt:1}]));
  deepEqual(world.profile(),told);
  // A clock that breaks costs the measure, not the step.
  let broken=false;
  const fragile=await made(t,yard,{profile:()=>{if(broken)throw new Error('no clock');return 0;}});
  broken=true;
  equal(fragile.step(walk(fragile)).tick,1);
  ok(Number.isNaN(fragile.profile().total));
  // Without a clock nothing is told, and the backend is not asked to time itself.
  const plain=await made(t,yard);
  plain.step();
  equal(plain.profile(),null);
  await rejects(createWorld(yard,{profile:true}),/profile is a clock/);
});

test('the time is found where the work is: actors, solver, sensors, births',async t=>{
  // Four worlds, each with much of one thing and nothing else.
  const grid=(count,step,y)=>Array.from({length:count},(_,i)=>[(i%16)*step-8*step,y,Math.floor(i/16)*step-8*step]);
  const document=(nodes,simulation)=>({format:'this.world/1',scene:{version:'2',nodes},simulation});
  const crowd=grid(96,1.2,0).map((position,i)=>({id:'a'+i,position,primitive:{kind:'sphere',radius:.35}}));
  const pile=Array.from({length:200},(_,i)=>({id:'b'+i,position:[(i%5)*.45-1,.25+Math.floor(i/25)*.5,(Math.floor(i/5)%5)*.45-1],primitive:box(.2,.2,.2)}));
  const zones=Array.from({length:16},(_,i)=>({id:'z'+i,position:[0,20,0],primitive:box(8,8,8)})), movers=grid(120,1,20).map((position,i)=>({id:'m'+i,position,primitive:{kind:'sphere',radius:.1}}));
  const floats=grid(200,1,.5).map((position,i)=>({id:'s'+i,position,primitive:box(.1,.1,.1)}));
  const late=Array.from({length:32},(_,i)=>({id:'late'+i,position:[(i%8)*1.5-6,.5,Math.floor(i/8)*1.5-10],primitive:box(.2,.2,.2)}));
  const scenes={
    actors:[document(crowd,{actors:crowd.map(({id})=>({id}))}),world=>[crowd.map(({id})=>world.actor(id).intent([.6,.6],world.tick))]],
    solve:[document(pile,{bodies:pile.map(({id})=>({id,mode:'dynamic',shape:half(.2,.2,.2),canSleep:false}))}),()=>[]],
    sense:[document([...zones,...movers],{gravity:[0,0,0],bodies:[...zones.map(({id})=>({id,mode:'fixed',sensor:true,shape:half(8,8,8)})),...movers.map(({id})=>({id,mode:'kinematic',shape:{kind:'sphere',radius:.1}}))]}),()=>[]],
    // Thirty-two births at a tick, and as many departures at the next, over two hundred sleepers.
    settle:[document([...floats,...late],{bodies:[...floats.map(({id})=>({id,mode:'fixed',shape:half(.1,.1,.1)})),...late.map(({id})=>({id,mode:'dynamic',shape:half(.2,.2,.2),activation:'host'}))]}),
      world=>world.tick===0?[[],{spawns:late.map(({id})=>({body:id,atTick:0}))}]:[]]};
  for(const [part,[source,commands]] of Object.entries(scenes)){
    // The least of five runs: a busy machine only ever adds time, and to any part.
    const least=Object.fromEntries(PARTS.map(name=>[name,Infinity])), steps=part==='settle'?1:40;
    let calmest=null;
    for(let run=0;run<5;run++){
      const world=await made(t,source,{profile:()=>performance.now()}), inspector=createWorldInspector(world,source);
      for(let i=0;i<steps;i++)inspector.step(...commands(world));
      const {parts,totalMillis}=inspector.report().engine;
      equal(parts.steps,steps);
      ok(Math.abs(PARTS.reduce((sum,name)=>sum+parts[name],0)-parts.total)<1e-6);
      // Told by the world, it is inside what the inspector saw from outside.
      ok(parts.total<=totalMillis+.05*steps,parts.total+' of '+totalMillis);
      for(const name of PARTS)least[name]=Math.min(least[name],parts[name]);
      if(!calmest||parts.total<calmest.total)calmest=parts;
    }
    ok(PARTS.every(name=>name===part||least[name]<least[part]),part+' is not the largest: '+JSON.stringify(least));
    if(part==='solve'){
      // The backend's own account of the same step, by its own clock.
      const {backend}=calmest;
      ok(backend.step<=calmest.solve*1.05&&backend.step>calmest.solve*.5,JSON.stringify(calmest));
      ok(backend.solver>0&&backend.narrow>0&&backend.solver+backend.narrow+backend.broad<=backend.step*1.05,JSON.stringify(backend));
    }
  }
});

test('the memory of the physics is followed from outside, and only grows',()=>{
  // In a process of its own: a module is instantiated once, and it must be watched before that.
  const script=`
    import {watchWasmMemory,readHeap} from '@this-rs/3d/world-profile';
    const untouched=WebAssembly.instantiate, watch=watchWasmMemory(), none=watch.bytes();
    const {createWorld}=await import('@this-rs/3d/world');
    const {yard}=await import('./support/world-tools-fixture.mjs');
    const world=await createWorld(yard), small=watch.bytes();
    // Three hundred thousand numbers of terrain, twice over in the backend and with its tree: megabytes, not a page.
    const side=180, vertices=[], triangles=[];
    for(let z=0;z<side;z++)for(let x=0;x<side;x++)vertices.push(x/2-45,Math.sin(x*z/50),z/2-45);
    for(let z=0;z+1<side;z++)for(let x=0;x+1<side;x++){const a=z*side+x;triangles.push(a,a+side,a+1,a+1,a+side,a+side+1);}
    const wide=await createWorld({...yard,simulation:{...yard.simulation,terrain:{vertices,triangles}}}), large=watch.bytes();
    wide.dispose();
    const after=watch.bytes(), count=watch.count;
    // A module of another kind, a memory of one page, the promise and its result untouched.
    const tiny=Uint8Array.of(0,97,115,109,1,0,0,0,5,3,1,0,1,7,5,1,1,109,2,0);
    const {instance}=await WebAssembly.instantiate(tiny), alone=await WebAssembly.instantiate(new WebAssembly.Module(tiny));
    await new Promise(done=>setTimeout(done));
    const more=watch.bytes()-after, refused=await WebAssembly.instantiate(Uint8Array.of(1,2,3)).catch(error=>error.name);
    watch.stop();
    await WebAssembly.instantiate(tiny);
    const heap=await readHeap();
    console.log(JSON.stringify({none,small,large,after,count,more,pages:[instance,alone].map(one=>one.exports.m.buffer.byteLength),refused,back:WebAssembly.instantiate===untouched,last:watch.count,heap}));
    world.dispose();`;
  const {status,stdout,stderr}=spawnSync(process.execPath,['--input-type=module','-e',script],{cwd:fileURLToPath(new URL('..',import.meta.url)),encoding:'utf8'});
  equal(status,0,stderr);
  const told=JSON.parse(stdout);
  equal(told.none,0);
  ok(told.small>65536&&told.small%65536===0,told.small+' bytes for a small world');
  // The least the backend must hold: twelve bytes a vertex and twelve a triangle.
  ok(told.large-told.small>180*180*12+179*179*2*12,(told.large-told.small)+' bytes more for the terrain');
  equal(told.after,told.large,'a disposed world gives nothing back to the page');
  // Node itself may have one of its own among them. The two that follow are counted, and the one after `stop` is not.
  deepEqual([told.last-told.count,told.more,told.pages,told.refused,told.back],[2,131072,[65536,65536],'CompileError',true]);
  equal(told.heap.source,'process.memoryUsage');ok(told.heap.bytes>1e6);
});

test('the heap is told by whoever can, and by nobody rather than wrongly',async()=>{
  deepEqual(await readHeap({performance:{memory:{usedJSHeapSize:42}}}),{bytes:42,source:'performance.memory'});
  deepEqual(await readHeap({crossOriginIsolated:true,performance:{memory:{usedJSHeapSize:42},measureUserAgentSpecificMemory:async()=>({bytes:7})}}),{bytes:7,source:'measureUserAgentSpecificMemory'});
  deepEqual(await readHeap({crossOriginIsolated:true,performance:{measureUserAgentSpecificMemory:async()=>{throw new Error('later');}}}),null);
  equal(await readHeap({performance:{}}),null);equal(await readHeap({}),null);
});

// A context whose queries are ready `after` polls later, and take what the test says.
function context({after=1,bits=64,times=[2e6]}={}){
  const state={disjoint:false,lost:false,open:null,made:0,deleted:0,age:new Map(),begun:[]};
  const ext={TIME_ELAPSED_EXT:1,QUERY_COUNTER_BITS_EXT:2,GPU_DISJOINT_EXT:3};
  const gl={QUERY_RESULT_AVAILABLE:4,QUERY_RESULT:5,
    getExtension:name=>name==='EXT_disjoint_timer_query_webgl2'?ext:null,getQuery:()=>bits,isContextLost:()=>state.lost,
    getParameter:()=>{const was=state.disjoint;state.disjoint=false;return was;},
    createQuery:()=>({number:state.made++}),deleteQuery(query){state.deleted++;query.gone=true;},
    beginQuery(target,query){equal(state.open,null);state.open=query;state.begun.push(query);},endQuery(){state.age.set(state.open,0);state.open=null;},
    getQueryParameter(query,what){
      if(query.gone)return null;
      if(what===4){const age=state.age.get(query);state.age.set(query,age+1);return age>=after;}
      ok(state.age.get(query)>after,'read before it was ready');
      return times[query.number%times.length];
    }};
  return {gl,state};
}

test('GPU passes are timed by name, read when ready, and thrown away when the GPU was interrupted',()=>{
  const {gl,state}=context({times:[1e6,5e6,2e6,6e6,3e6,7e6]}), timer=createGpuTimer(gl,{keep:2});
  equal(timer.supported,true);
  let drawn=0;
  for(let frame=0;frame<3;frame++){
    equal(timer.time('shadows',()=>++drawn),drawn);
    timer.time('colour',()=>{drawn++;});
    timer.poll();
  }
  equal(drawn,6);
  for(let i=0;i<8;i++)timer.poll();
  deepEqual(timer.report(),{status:'ok',pending:0,discarded:0,skipped:0,passes:{shadows:{samples:2,last:3,median:3,most:3},colour:{samples:2,last:7,median:7,most:7}}});
  deepEqual([state.made,state.deleted],[6,6]);
  // Interrupted while two were under way: neither is a time.
  timer.time('colour',()=>{});timer.time('colour',()=>{});
  state.disjoint=true;
  equal(timer.poll(),0);
  deepEqual([timer.report().discarded,timer.report().passes.colour.samples,state.deleted],[2,2,8]);
  // A draw that fails still ends its query; passes do not nest.
  throws(()=>timer.time('colour',()=>{throw new Error('no');}),/no/);equal(state.open,null);
  throws(()=>timer.time('outer',()=>timer.time('inner',()=>{})),/already being timed/);
  // A page that forgets to poll keeps drawing, and hoards nothing.
  const hoard=context(), full=createGpuTimer(hoard.gl,{pending:3});
  for(let i=0;i<10;i++)full.time('all',()=>{});
  deepEqual([full.report().pending,full.report().skipped,hoard.state.made],[3,7,3]);
  full.dispose();full.dispose();equal(hoard.state.deleted,3);
  // Someone else cleans the context, as a scene that is taken down does: the next ones are read all the same.
  const shared=context(), beside=createGpuTimer(shared.gl);
  beside.time('all',()=>{});beside.time('all',()=>{});
  for(const query of shared.state.begun)shared.gl.deleteQuery(query);
  beside.time('all',()=>{});beside.poll();beside.poll();
  deepEqual([beside.report().pending,beside.report().discarded,beside.report().passes.all?.samples],[0,2,1]);
  // A lost context, and one that has no timer or one that counts nothing: the drawing goes on.
  const gone=context(), canvas=new EventTarget();
  gone.gl.canvas=canvas;
  const losing=createGpuTimer(gone.gl);
  losing.time('all',()=>{});gone.state.lost=true;
  equal(losing.poll(),0);equal(losing.report().status,'context-lost');equal(losing.time('all',()=>3),3);
  // The context comes back without the queries it had, and between two frames nobody may have noticed.
  gone.state.lost=false;canvas.dispatchEvent(new Event('webglcontextrestored'));
  losing.time('all',()=>{});
  canvas.dispatchEvent(new Event('webglcontextlost'));canvas.dispatchEvent(new Event('webglcontextrestored'));
  deepEqual([losing.poll(),losing.report()],[0,{status:'ok',pending:0,discarded:2,skipped:0,passes:{}}]);
  losing.time('all',()=>{});losing.poll();equal(losing.poll(),1);equal(losing.report().passes.all.samples,1);
  for(const other of [context({bits:0}).gl,{getExtension:()=>null,isContextLost:()=>false}]){
    const none=createGpuTimer(other);
    equal(none.time('all',()=>5),5);equal(none.poll(),0);
    deepEqual([none.supported,none.report().status],[false,'unsupported']);
  }
});
