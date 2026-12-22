import test from 'node:test';
import {deepEqual, equal, ok, rejects, throws} from 'node:assert/strict';
import {createWorld} from '@this-rs/3d/world';
import {createInputHost, createPredictedClient} from '@this-rs/3d/prediction';
import {MOTION_STEP} from '@this-rs/3d/motion';

const SPEED=2;
const ball={kind:'sphere',radius:.3};
const source={format:'this.world/1',seed:7,scene:{version:'2',nodes:[
  {id:'alpha',position:[-3,0,0],primitive:ball},{id:'beta',position:[3,0,1],primitive:ball},
  {id:'wall',position:[0,1,-3],primitive:{kind:'box',width:6,height:2,depth:.4}},
  {id:'crate',position:[-1,.3,0],primitive:{kind:'box',width:.6,height:.6,depth:.6}}]},
  simulation:{actors:[{id:'alpha',speed:SPEED},{id:'beta',speed:SPEED}],bodies:[
    {id:'wall',mode:'fixed',shape:{kind:'box',halfExtents:[3,1,.2]}},
    {id:'crate',mode:'dynamic',shape:{kind:'box',halfExtents:[.3,.3,.3]},density:40}]}};
const rng=seed=>()=>(seed=(Math.imul(seed,1664525)+1013904223)>>>0)/2**32;
// Scripted pads: each actor walks a different, non-periodic pattern.
const pad=(actor,tick)=>{
  const phase=Math.floor(tick/(actor==='alpha'?37:53))%4, turn=actor==='alpha'?1:-1;
  return [[turn,0],[0,-1],[-turn*.6,.8],[0,0]][phase];
};
const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2]);

// A lossy, jittery, duplicating link driven by one seeded generator.
function link(random,{latency,jitter,loss,duplicate}){
  const queue=[];
  return {
    send(now,message){
      if(random()<loss)return 'lost';
      const copies=random()<duplicate?2:1;
      for(let n=0;n<copies;n++)queue.push({at:now+latency+Math.floor(random()*(jitter+1)),message:structuredClone(message)});
      return copies===2?'duplicated':'sent';
    },
    deliver(now){
      const due=queue.filter(row=>row.at<=now);
      for(const row of due)queue.splice(queue.indexOf(row),1);
      return due.map(row=>row.message);
    },
    get waiting(){return queue.length;},
  };
}

async function session(t,{ticks,profile,seed,lead=6,window=32,reconcile=true}){
  const random=rng(seed), world=await createWorld(source);
  t.after(()=>world.dispose());
  const host=createInputHost(world,{actors:['alpha','beta'],maxLead:window});
  const truth=[{alpha:world.pose('alpha').position,beta:world.pose('beta').position}];
  const sizes={command:0,receipt:0}, traffic={lostUp:0,lostDown:0,duplicated:0,retransmits:0};
  const peers=[];
  for(const actor of ['alpha','beta']){
    const client=await createPredictedClient({createWorld,source,actor,window});
    t.after(()=>client.dispose());
    // Control without correction: local input applied to a private world.
    const naive=await createWorld(source);
    t.after(()=>naive.dispose());
    peers.push({actor,client,naive,up:link(random,profile),down:link(random,profile),predicted:[],blind:[],maxLead:0});
  }
  const pump=async(now,inputs)=>{
    for(const peer of peers){
      // Clients keep `lead` ticks ahead of the host so commands arrive in time.
      while(inputs&&peer.client.tick<now+lead){
        const move=pad(peer.actor,peer.client.tick), tick=peer.client.tick;
        const command=peer.client.input(move);
        if(!command)break;
        sizes.command=Math.max(sizes.command,JSON.stringify(command).length);
        if(peer.up.send(now,command)==='lost')traffic.lostUp++;
        peer.predicted[tick+1]=peer.client.pose(peer.actor).position;
        peer.naive.step([peer.naive.actor(peer.actor).intent(move,tick)]);
        peer.blind[tick+1]=peer.naive.pose(peer.actor).position;
      }
      peer.maxLead=Math.max(peer.maxLead,peer.client.lead);
      for(const command of peer.up.deliver(now))host.submit(command);
    }
    const receipt=host.step();
    truth[receipt.tick]={alpha:world.pose('alpha').position,beta:world.pose('beta').position};
    sizes.receipt=Math.max(sizes.receipt,JSON.stringify(receipt).length);
    for(const peer of peers){
      const outcome=peer.down.send(now,receipt);
      if(outcome==='lost')traffic.lostDown++;else if(outcome==='duplicated')traffic.duplicated++;
      for(const message of peer.down.deliver(now))if(reconcile)await peer.client.receive(message);
      // Ask again for receipts that are known to be missing.
      for(const tick of reconcile?peer.client.missing():[]){
        const again=host.receipt(tick);
        if(again){traffic.retransmits++;peer.down.send(now,again);}
      }
    }
  };
  for(let now=0;now<ticks;now++)await pump(now,true);
  return {host,world,peers,truth,sizes,traffic,pump};
}
const drain=async(run,from)=>{
  // Inputs stop; the host runs on long enough to pass every predicted tick.
  let now=from;
  for(;now<from+60;now++)await run.pump(now,false);
  // Then the host stops too: flush what is in flight and ask for the lost tail.
  for(const peer of run.peers){
    for(let late=now;late<now+20;late++)for(const message of peer.down.deliver(late))await peer.client.receive(message);
    for(let tick=peer.client.confirmedTick+1;tick<=run.host.tick;tick++)await peer.client.receive(run.host.receipt(tick));
  }
};

const rough={latency:2,jitter:3,loss:.12,duplicate:.1};
test('two predicting clients converge on the authority under delay, jitter, loss, duplication and reordering',async t=>{
  const lead=6, run=await session(t,{ticks:360,profile:rough,seed:0xc0ffee,lead});
  ok(run.traffic.lostUp>20&&run.traffic.lostDown>20&&run.traffic.duplicated>20,JSON.stringify(run.traffic));
  const hostStats=run.host.stats();
  ok(hostStats.stale>0&&hostStats.duplicate>0,'late and duplicated commands reached the host: '+JSON.stringify(hostStats));
  // While running: the error of a client's own predicted position is bounded
  // by what `lead + link delay` ticks of full-speed motion can undo.
  for(const peer of run.peers){
    let worst=0, blind=0;
    for(let tick=1;tick<run.truth.length;tick++){
      if(peer.predicted[tick])worst=Math.max(worst,distance(peer.predicted[tick],run.truth[tick][peer.actor]));
      if(peer.blind[tick])blind=Math.max(blind,distance(peer.blind[tick],run.truth[tick][peer.actor]));
    }
    const bound=2*SPEED*MOTION_STEP*peer.maxLead;
    ok(worst<=bound,`${peer.actor}: predicted error ${worst} m within ${bound} m`);
    // Control: the same inputs with no reconciliation exceed the error measured with it.
    ok(blind>worst*1.3,`${peer.actor}: uncorrected ${blind} m against reconciled ${worst} m`);
    const stats=peer.client.stats();
    ok(stats.rollbacks>0&&stats.duplicates>0&&stats.buffered>0,JSON.stringify(stats));
    ok(peer.maxLead<=32&&stats.pending<=32&&stats.held<=32,'bounded buffers');
    t.diagnostic(JSON.stringify({actor:peer.actor,worst,blind,bound,maxLead:peer.maxLead,...stats}));
  }
  await drain(run,360);
  for(const peer of run.peers){
    equal(peer.client.status,'live');
    equal(peer.client.confirmedTick,run.host.tick);
    deepEqual(peer.client.confirmedCheckpoint(),run.world.checkpoint(),'confirmed state is the authority state');
    equal(peer.client.tick,run.host.tick);
    for(const id of ['alpha','beta','crate'])deepEqual(peer.client.pose(id),run.world.pose(id),'prediction settles on the authority: '+id);
    ok(distance(peer.naive.pose(peer.actor).position,run.world.pose(peer.actor).position)>.2,'the uncorrected control never comes back');
  }
  // The same journal read back with no network reproduces the authority.
  const offline=await createWorld(source);
  t.after(()=>offline.dispose());
  for(const row of run.world.journal())deepEqual(offline.step(row.commands),row);
  deepEqual(offline.checkpoint(),run.world.checkpoint());
  ok(run.sizes.command<120&&run.sizes.receipt<2000,JSON.stringify(run.sizes));
  t.diagnostic(JSON.stringify({sizes:run.sizes,traffic:run.traffic,host:run.host.stats()}));
});

test('on a clean link own prediction is exact, and a client alone in the world never rolls back',async t=>{
  const run=await session(t,{ticks:200,profile:{latency:1,jitter:0,loss:0,duplicate:0},seed:3,lead:4});
  for(const peer of run.peers){
    const stats=peer.client.stats();
    // The other player's input is unknown in advance: only that causes rollbacks.
    ok(stats.confirmed>190&&stats.duplicates===0&&stats.buffered===0&&stats.stale===0,JSON.stringify(stats));
    let worst=0;
    // The first command of each client was sent before any lead existed and
    // arrives one tick late; after that start-up, prediction is exact.
    for(let tick=10;tick<run.truth.length;tick++)if(peer.predicted[tick])worst=Math.max(worst,distance(peer.predicted[tick],run.truth[tick][peer.actor]));
    ok(worst<1e-9,'own prediction error on a clean link: '+worst);
  }
  const hostStats=run.host.stats();
  deepEqual({stale:hostStats.stale,early:hostStats.early,duplicate:hostStats.duplicate,unknown:hostStats.unknown},{stale:2,early:0,duplicate:0,unknown:0});
  // A single client alone in the world never rolls back at all.
  const solo=structuredClone(source);
  solo.simulation.actors=[solo.simulation.actors[0]];solo.scene.nodes=solo.scene.nodes.filter(node=>node.id!=='beta');
  const world=await createWorld(solo), host=createInputHost(world,{actors:['alpha']});
  const client=await createPredictedClient({createWorld,source:solo,actor:'alpha'});
  t.after(()=>{world.dispose();client.dispose();});
  const sent=[];
  for(let now=0;now<120;now++){
    while(client.tick<now+3)sent.push(client.input(pad('alpha',client.tick)));
    for(const command of sent.splice(0))equal(host.submit(command),'accepted');
    await client.receive(host.step());
  }
  deepEqual((({rollbacks,matched,confirmed})=>({rollbacks,matched,confirmed}))(client.stats()),{rollbacks:0,matched:120,confirmed:120});
});

test('stale, early, duplicate and foreign commands are refused by the host and never applied late',async t=>{
  const world=await createWorld(source), control=await createWorld(source);
  t.after(()=>{world.dispose();control.dispose();});
  const host=createInputHost(world,{actors:['alpha'],maxLead:8});
  for(let i=0;i<5;i++){host.step();control.step();}
  equal(host.submit({actor:'alpha',tick:4,move:[1,0]}),'stale');
  equal(host.submit({actor:'alpha',tick:13,move:[1,0]}),'early');
  equal(host.submit({actor:'beta',tick:5,move:[1,0]}),'unknown');
  equal(host.submit({actor:'alpha',tick:6,move:[1,0]}),'accepted');
  equal(host.submit({actor:'alpha',tick:6,move:[-1,0]}),'duplicate');
  for(const bad of [null,{actor:'alpha',tick:6},{actor:'alpha',tick:6,move:[2,0]},{actor:'alpha',tick:6.5,move:[0,0]},
    {actor:'alpha',tick:6,move:[0,0],speed:9},{actor:'alpha',tick:6,move:[0,NaN]},{actor:7,tick:6,move:[0,0]}])
    throws(()=>host.submit(bad),/Invalid input command/);
  // Tick 5 has no command: the refused ones changed nothing.
  deepEqual(host.step(),control.step());
  const applied=host.step();
  deepEqual(applied.commands,[{actor:'alpha',observedAt:6,move:[1,0]}]);
  deepEqual(host.stats(),{accepted:1,stale:1,early:1,duplicate:1,unknown:1,repaired:0,queued:0});
  deepEqual(host.receipt(7),applied);equal(host.receipt(8),undefined);equal(host.receipt(0),undefined);
  throws(()=>createInputHost(world,{actors:['ghost']}),/Unknown actor/);
  throws(()=>createInputHost(world,{actors:['alpha','alpha']}),TypeError);
  throws(()=>createInputHost(world,{actors:['alpha'],maxLead:0}),RangeError);
});

test('a silent link stalls prediction at the window; reconnection replays the journal, never a checkpoint',async t=>{
  const world=await createWorld(source), host=createInputHost(world,{actors:['alpha','beta']});
  const client=await createPredictedClient({createWorld,source,actor:'alpha',window:16});
  t.after(()=>{world.dispose();client.dispose();});
  // 100 host ticks while the client hears nothing.
  let refused=0;
  for(let now=0;now<100;now++){
    const command=client.input(pad('alpha',client.tick));
    if(command)host.submit(command);else refused++;
    host.submit({actor:'beta',tick:host.tick,move:pad('beta',host.tick)});
    host.step();
  }
  equal(client.lead,16,'prediction stops a window ahead of confirmation');
  equal(refused,84);equal(client.stats().pending,16);
  // A receipt from far ahead is dropped, not buffered without bound.
  await client.receive(host.receipt(100));
  equal(client.stats().dropped,1);equal(client.stats().held,0);
  // Reconnect: ask the host journal for every tick in order.
  for(let tick=1;tick<=100;tick++)equal(await client.receive(host.receipt(tick)),'live');
  equal(client.confirmedTick,100);
  deepEqual(client.confirmedCheckpoint(),world.checkpoint());
  deepEqual(client.pose('alpha'),world.pose('alpha'));deepEqual(client.pose('beta'),world.pose('beta'));
  equal(client.tick,100);
  ok(client.input([1,0]),'prediction resumes');
  // A host that kept only 8 receipts cannot serve an older tick.
  const short=await createWorld(source,{journalLimit:8}), forgetful=createInputHost(short,{actors:['alpha']});
  t.after(()=>short.dispose());
  for(let i=0;i<20;i++)forgetful.step();
  equal(forgetful.receipt(12),undefined);ok(forgetful.receipt(13));
});

test('a receipt this build cannot reproduce stops the client instead of being trusted',async t=>{
  const world=await createWorld(source), host=createInputHost(world,{actors:['alpha']});
  const client=await createPredictedClient({createWorld,source,actor:'alpha'});
  t.after(()=>{world.dispose();client.dispose();});
  host.submit(client.input([1,0]));
  equal(await client.receive(host.step()),'live');
  host.submit(client.input([1,0]));
  const forged=structuredClone(host.step());
  forged.events[0].position[0]+=.25;
  equal(await client.receive(forged),'desynchronized');
  equal(client.confirmedTick,2,'the forged tick was replayed locally but is not confirmed as matching');
  throws(()=>client.input([1,0]),/desynchronized/);
  await rejects(client.receive(host.step()),/desynchronized/);
  for(const bad of [null,{tick:0,commands:[]},{tick:1},{tick:1.5,commands:[]}]){
    const other=await createPredictedClient({createWorld,source,actor:'alpha'});
    t.after(()=>other.dispose());
    await rejects(other.receive(bad),/Invalid tick receipt/);
  }
  await rejects(createPredictedClient({createWorld,source,actor:'ghost'}),/Unknown actor/);
  await rejects(createPredictedClient({createWorld,source,actor:'alpha',window:0}),TypeError);
});

test('receipts that waited for one make one new prediction between them, not one each',async t=>{
  const authority=await createWorld(source), client=await createPredictedClient({createWorld,source,actor:'alpha'});
  t.after(()=>{authority.dispose();client.dispose();});
  for(let k=0;k<20;k++)client.input([0,0]);
  const receipts=Array.from({length:12},()=>authority.step([authority.actor('alpha').intent([1,0],authority.tick)]));
  for(const receipt of receipts.slice(1).reverse())await client.receive(receipt);
  deepEqual([client.confirmedTick,client.stats().rollbacks,client.stats().held],[0,0,11]);
  await client.receive(receipts[0]);
  deepEqual([client.confirmedTick,client.tick,client.stats().rollbacks,client.stats().resimulated],[12,20,1,8]);
  deepEqual(client.confirmedCheckpoint(),authority.checkpoint());
});
