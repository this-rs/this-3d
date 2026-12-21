import test from 'node:test';
import {deepEqual, equal, ok, throws} from 'node:assert/strict';
import {createWorld} from '@this-rs/3d/world';
import {MODULE_API, createModuleHost} from '@this-rs/3d/modules';

const ball={kind:'sphere',radius:.3};
const source={format:'this.world/1',seed:3,scene:{version:'2',nodes:[
  {id:'scout',position:[-3,0,0],primitive:ball},{id:'guard',position:[3,0,2],primitive:ball},
  {id:'wall',position:[0,1,-3],primitive:{kind:'box',width:6,height:2,depth:.4}},
  {id:'crate',position:[0,.3,0],primitive:{kind:'box',width:.6,height:.6,depth:.6}}]},
  simulation:{actors:[{id:'scout',speed:2},{id:'guard',speed:2}],bodies:[
    {id:'wall',mode:'fixed',shape:{kind:'box',halfExtents:[3,1,.2]}},
    {id:'crate',mode:'dynamic',shape:{kind:'box',halfExtents:[.3,.3,.3]},density:40}]}};
const fresh=async t=>{const world=await createWorld(source);t.after(()=>world.dispose());return world;};
const budget={commands:4,stateBytes:256};
// Walks the scout toward the crate using only what it was granted.
const seeker=(version=1,extra={})=>({api:MODULE_API,id:'seeker',version,requires:['pose','intent:scout'],budget,
  tick({state,view}){
    const me=view.pose('scout').position, goal=view.pose('crate').position;
    const dx=goal[0]-me[0], dz=goal[2]-me[2], length=Math.hypot(dx,dz)||1;
    return {state:{steps:(state?.steps??0)+1},intents:[{actor:'scout',move:[dx/length,dz/length]}]};
  },...extra});
const grants={seeker:['pose','intent:scout','raycast'],watcher:['pose','raycast','observe:guard'],pusher:['wrench:crate','rigidBodyKinematics']};

test('an authorized module drives its actor; the journal replays with no module at all',async t=>{
  const world=await fresh(t), host=createModuleHost(world,{grants});
  host.register(seeker());
  const first=host.step();
  deepEqual(first.modules,[{id:'seeker',version:1,status:'ok'}]);
  deepEqual(first.receipt.commands.map(({actor,observedAt})=>[actor,observedAt]),[['scout',0]]);
  for(let i=1;i<60;i++)host.step();
  ok(world.pose('scout').position[0]>-1.3,'the scout walked toward the crate');
  deepEqual(host.state('seeker'),{id:'seeker',version:1,status:'ok',strikes:0,state:{steps:60}});
  // Module output is ordinary commands: a cold world reproduces every receipt.
  const cold=await fresh(t);
  for(const row of world.journal())deepEqual(cold.step(row.commands,{wrenches:row.wrenches}),row);
  deepEqual(cold.checkpoint(),world.checkpoint());
  // Two hosts with the same modules agree tick for tick.
  const twin=await fresh(t), other=createModuleHost(twin,{grants});
  other.register(seeker());
  for(let i=0;i<60;i++)other.step();
  deepEqual(twin.journal(),world.journal());
  // The host's own commands and options go through unchanged beside the module's.
  const both=host.step([world.actor('guard').intent([0,-1],world.tick)],{wrenches:[{body:'crate',atTick:world.tick,force:[0,0,5]}]});
  deepEqual(both.receipt.commands.map(command=>command.actor),['guard','scout']);
  equal(both.receipt.wrenches[0].body,'crate');
});

test('a module sees only the capabilities it declared and was granted',async t=>{
  const world=await fresh(t), host=createModuleHost(world,{grants});
  let seen;
  host.register({api:MODULE_API,id:'watcher',version:1,requires:['pose','observe:guard'],budget,
    tick({view,tick}){seen={keys:Object.keys(view).sort(),frozen:Object.isFrozen(view)&&Object.isFrozen(view.observe),observers:Object.keys(view.observe),tick};return {state:null};}});
  host.step();
  // `raycast` was granted but not declared: it is not handed over.
  deepEqual(seen,{keys:['observe','pose','tick'],frozen:true,observers:['guard'],tick:0});
  for(const requires of [['pose','sweepSphere'],['intent:guard'],['observe:scout'],['wrench:crate']])
    throws(()=>host.register({...seeker(),id:'seeker',requires}),/was not granted/);
  throws(()=>host.register({...seeker(),id:'stranger'}),/was not granted/,'no grant at all');
  for(const bad of [{...seeker(),api:'this.module/2'},{...seeker(),id:'Seeker'},{...seeker(),version:0},{...seeker(),version:1.5},
    {...seeker(),tick:'code'},{...seeker(),requires:['pose','pose']},{...seeker(),requires:['step']},{...seeker(),requires:['intent:']},
    {...seeker(),budget:{commands:65,stateBytes:256}},{...seeker(),budget:{commands:1,stateBytes:1}},{...seeker(),budget:{commands:1,stateBytes:256,millis:0}},
    {...seeker(),secret:true},{...seeker(),migrate:1},null])throws(()=>host.register(bad),/module:/);
  host.register(seeker());
  throws(()=>host.register(seeker()),/already registered/);
  throws(()=>createModuleHost(world,{grants:{seeker:['teleport']}}),/invalid grant/);
  throws(()=>createModuleHost(world,{grants,maxStrikes:0}),/invalid host options/);
});

test('a read-only module changes no receipt',async t=>{
  const world=await fresh(t), plain=await fresh(t), host=createModuleHost(world,{grants});
  let hits=0;
  host.register({api:MODULE_API,id:'watcher',version:1,requires:['pose','raycast','observe:guard'],budget:{commands:0,stateBytes:128},
    tick({view,state}){
      if(view.raycast({origin:[0,1,5],direction:[0,0,-1],maxDistance:20}))hits++;
      return {state:{seen:(state?.seen??0)+view.observe.guard().visible.length}};
    }});
  for(let i=0;i<40;i++){
    const move=[Math.cos(i/7),Math.sin(i/7)].map(v=>v*.9);
    deepEqual(host.step([world.actor('guard').intent(move,world.tick)]).receipt,plain.step([plain.actor('guard').intent(move,plain.tick)]));
  }
  equal(hits,40);ok(host.state('watcher').state.seen>0);
  deepEqual(world.checkpoint(),plain.checkpoint());
});

test('budgets: every kind of overrun is a fault with its reason; three in a row suspend the module',async t=>{
  const world=await fresh(t);
  let time=0, cost=0, mode='good';
  const host=createModuleHost(world,{grants,maxStrikes:3,now:()=>time});
  host.register({api:MODULE_API,id:'seeker',version:1,requires:['pose','intent:scout'],budget:{commands:1,stateBytes:64,millis:2},
    tick({state}){
      time+=cost;
      const good={state:{n:(state?.n??0)+1},intents:[{actor:'scout',move:[1,0]}]};
      return {
        foreign:()=>({...good,intents:[{actor:'guard',move:[1,0]}]}),
        flood:()=>({...good,intents:[good.intents[0],{actor:'scout',move:[0,1]}]}),
        fast:()=>({...good,intents:[{actor:'scout',move:[1,1]}]}),
        bloat:()=>({...good,state:{pad:'x'.repeat(200)}}),
        cyclic:()=>{const loop={};loop.self=loop;return {...good,state:loop};},
        extra:()=>({...good,teleport:[0,0,0]}),
        wrench:()=>({state:good.state,wrenches:[{body:'crate',force:[1,0,0]}]}),
        throws:()=>{throw new Error('boom');},
        nothing:()=>undefined,
        good:()=>good,
      }[mode]();
    }});
  const expected={foreign:/may not command: guard/,flood:/command budget exceeded/,fast:/invalid intent/,bloat:/state exceeds 64 bytes/,
    cyclic:/state is not JSON/,extra:/invalid tick output/,wrench:/may not push: crate/,throws:/boom/,nothing:/invalid tick output/};
  host.step();
  let good=1;
  for(const [name,pattern] of Object.entries(expected)){
    mode=name;
    const before=world.pose('scout').position[0], [report]=host.step().modules;
    equal(report.status,'fault',name);ok(pattern.test(report.reason),name+': '+report.reason);
    equal(world.pose('scout').position[0],before,name+': the faulty tick moved nothing');
    deepEqual(host.state('seeker').state,{n:good},name+': the last good state is kept');
    mode='good';
    equal(host.step().modules[0].status,'ok');
    deepEqual(host.state('seeker').state,{n:++good});
    equal(host.state('seeker').strikes,0,'a good tick clears the strikes');
  }
  // Time budget, with an injected clock.
  cost=5;
  const slow=host.step().modules[0];
  deepEqual([slow.status,slow.reason],['fault','time budget exceeded']);
  equal(host.step().modules[0].status,'fault');
  const third=host.step().modules[0];
  deepEqual([third.status,third.suspended],['fault',true]);
  const kept=host.state('seeker');
  deepEqual([kept.status,kept.strikes],['suspended',3]);
  // Suspended: not run, nothing contributed, state kept.
  cost=0;
  const before=world.pose('scout').position[0];
  deepEqual(host.step().modules,[{id:'seeker',version:1,status:'suspended'}]);
  equal(world.pose('scout').position[0],before);
  deepEqual(host.state('seeker').state,kept.state);
  host.resume('seeker');
  equal(host.step().modules[0].status,'ok');
  equal(host.state('seeker').state.n,kept.state.n+1);
  throws(()=>host.resume('ghost'),/not registered/);
});

test('a staged replacement is proven at the tick boundary and rolled back whole if it fails',async t=>{
  const world=await fresh(t), control=await fresh(t);
  const host=createModuleHost(world,{grants}), reference=createModuleHost(control,{grants});
  host.register(seeker());reference.register(seeker());
  for(let i=0;i<5;i++){host.step();reference.step();}
  // Statically wrong replacements are refused at once and stage nothing.
  for(const bad of [{...seeker(2),api:'this.module/0'},{...seeker(2),requires:['pose','intent:guard']},{...seeker(2),id:'other'}])
    throws(()=>host.stage(bad),/module:/);
  // Replacements that fail only when run: each is rolled back on its tick.
  const failing={
    'no migration':seeker(2),
    'migration throws':seeker(2,{migrate(){throw new Error('cannot read v1');}}),
    'migrated state too large':seeker(2,{migrate:()=>({pad:'x'.repeat(500)})}),
    'first tick faults':seeker(2,{migrate:state=>state,tick:()=>({state:null,intents:[{actor:'guard',move:[1,0]}]})}),
    'first tick throws':seeker(2,{migrate:state=>state,tick(){throw new Error('bad build');}}),
  };
  for(const [name,module] of Object.entries(failing)){
    host.stage(module);
    const [report]=host.step().modules;
    reference.step();
    deepEqual([report.status,report.version,report.reload.outcome,report.reload.from,report.reload.to],['ok',1,'rolled-back',1,2],name);
    ok(report.reload.reason.length>3,name);
    // Old module, journal, poses and state exactly as if nothing had been staged.
    deepEqual(host.state('seeker'),reference.state('seeker'),name);
    deepEqual(world.journal(),control.journal(),name);
    deepEqual(world.checkpoint(),control.checkpoint(),name);
  }
  // A valid replacement carries the state across and takes over on that tick.
  const steps=host.state('seeker').state.steps;
  host.stage(seeker(2,{migrate:(state,from)=>({steps:state.steps,from}),
    tick({state}){return {state:{...state,steps:state.steps+1},intents:[{actor:'scout',move:[0,1]}]};}}));
  const committed=host.step();
  deepEqual(committed.modules,[{id:'seeker',version:2,status:'ok',reload:{outcome:'committed',from:1,to:2}}]);
  deepEqual(committed.receipt.commands[0].move,[0,1]);
  deepEqual(host.state('seeker'),{id:'seeker',version:2,status:'ok',strikes:0,state:{steps:steps+1,from:1}});
  deepEqual(host.step().modules,[{id:'seeker',version:2,status:'ok'}],'the staging is consumed once');
  // Same version, no migrate: the state is handed over as it is.
  host.stage(seeker(2,{tick:({state})=>({state})}));
  equal(host.step().modules[0].reload.outcome,'committed');
  throws(()=>host.stage({api:MODULE_API,id:'watcher',version:3,requires:['pose'],budget,tick:()=>({state:null})}),/not registered/);
});

test('a batch the world refuses commits nothing: states, strikes and staged work survive',async t=>{
  const world=await fresh(t), host=createModuleHost(world,{grants});
  host.register(seeker());
  host.step();
  const before={state:host.state('seeker'),checkpoint:world.checkpoint(),journal:world.journal()};
  host.stage(seeker(2,{migrate:state=>state}));
  // The host itself supplies a stale command: the world rejects the whole tick.
  throws(()=>host.step([world.actor('guard').intent([1,0],world.tick+3)]),TypeError);
  deepEqual(host.state('seeker'),before.state);
  deepEqual(world.checkpoint(),before.checkpoint);deepEqual(world.journal(),before.journal);
  // The staged replacement is still pending and commits on the next good tick.
  const [report]=host.step().modules;
  deepEqual([report.version,report.reload.outcome],[2,'committed']);
});
