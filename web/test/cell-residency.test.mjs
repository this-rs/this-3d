import test from 'node:test';
import {deepEqual, equal, ok, throws, rejects} from 'node:assert/strict';
import {createCellResidency} from '@this-rs/3d/cell-residency';
import {createWorld} from '@this-rs/3d/world';

const SIZE=4, COLUMNS=8, ROWS=3;
const bodyOf=([i,j])=>`cell-${i}-${j}`;
const flush=()=>new Promise(resolve=>setImmediate(resolve));
// A loader whose requests finish only when the test says so.
function loader(){
  const pending=[], made=[];
  return {
    pending,made,
    prepare(cell,{signal,revision}){
      return new Promise((resolve,reject)=>pending.push({cell,revision,signal,
        finish(){
          const resource={cell,revision,body:bodyOf(cell),disposed:0,dispose(){if(this.disposed++)throw new Error('disposed twice: '+this.body);}};
          made.push(resource);resolve(resource);
        },
        fail:reason=>reject(new Error(reason))}));
    },
    // Requests reach the loader a microtask after pump(): let them arrive first.
    async finishAll(){
      await flush();
      for(const request of pending.splice(0))request.finish();
      await flush();
    },
  };
}
const cellsOf=rows=>rows.map(({cell})=>cell.join(','));

test('cells around the focus load nearest first under both budgets and publish together at a commit',async()=>{
  const io=loader(), residency=createCellResidency({cellSize:SIZE,loadRadius:1,keepRadius:2,maxResident:12,maxLoading:3,prepare:io.prepare});
  deepEqual(residency.focus([4.9,3.1]),[1,1]);
  deepEqual(residency.pump(),{loading:3,ready:0,resident:0,blocked:6});
  await flush();
  // Nearest first, then by column and row: the focus cell, then its west neighbours.
  deepEqual(io.pending.map(request=>request.cell.join(',')),['1,1','0,0','0,1']);
  deepEqual(residency.commit(0),{tick:0,added:[],removed:[],failed:[]},'nothing is published before it is whole');
  for(let round=0;round<3;round++){await io.finishAll();residency.pump();await flush();}
  const first=residency.commit(1);
  deepEqual(cellsOf(first.added),['0,0','0,1','0,2','1,0','1,1','1,2','2,0','2,1','2,2'],'the whole neighbourhood appears in one commit');
  deepEqual(cellsOf(residency.resident()),cellsOf(first.added));
  const stats=residency.stats();
  deepEqual([stats.started,stats.published,stats.peakLoading,stats.peakHeld,stats.resident],[9,9,3,9,9]);
  // Hysteresis: one cell east keeps the column behind, two cells east retires it.
  residency.focus([8,4]);residency.pump();await io.finishAll();
  const second=residency.commit(2);
  deepEqual([cellsOf(second.added),second.removed],[['3,0','3,1','3,2'],[]]);
  residency.focus([12,4]);residency.pump();await io.finishAll();
  // The budget is full: the column behind is retired first, the column ahead comes one commit later.
  equal(residency.stats().loading,0);
  const third=residency.commit(3);
  deepEqual([third.removed.map(cell=>cell.join(',')),third.added],[['0,0','0,1','0,2'],[]]);
  residency.pump();await io.finishAll();
  deepEqual(cellsOf(residency.commit(4).added),['4,0','4,1','4,2']);
  ok(residency.stats().peakHeld<=12&&residency.stats().peakLoading<=3);
  throws(()=>residency.commit(4),/tick must increase/);
  residency.close();
  ok(io.made.every(resource=>resource.disposed===1),'every prepared resource is released exactly once');
  throws(()=>residency.pump(),/closed/);
});

test('a cancelled request is never published, even when its loader ignores the abort and finishes late',async()=>{
  const io=loader(), residency=createCellResidency({cellSize:SIZE,loadRadius:1,keepRadius:1,maxResident:18,maxLoading:9,prepare:io.prepare});
  residency.focus([4,4]);residency.pump();await io.finishAll();residency.commit(0);
  // Look far east, then back before anything arrives.
  residency.focus([24,4]);residency.pump();await flush();
  const abandoned=[...io.pending];
  equal(abandoned.length,9);
  residency.focus([4,4]);residency.pump();
  ok(abandoned.every(request=>request.signal.aborted),'the loader is told');
  equal(residency.stats().cancelled,9);
  // The loads complete anyway.
  await io.finishAll();
  deepEqual(residency.commit(1),{tick:1,added:[],removed:[],failed:[]});
  const late=io.made.filter(resource=>resource.cell[0]>=5);
  equal(late.length,9);ok(late.every(resource=>resource.disposed===1),'late results are released at once');
  equal(residency.stats().discarded,9);
  // Reversed again: the same cells are requested afresh and do publish.
  residency.focus([24,4]);residency.pump();await io.finishAll();
  const again=residency.commit(2);
  deepEqual(cellsOf(again.added),['5,0','5,1','5,2','6,0','6,1','6,2','7,0','7,1','7,2']);
  equal(again.removed.length,9);
  // A candidate that is ready but no longer wanted at commit time is released, not published.
  residency.focus([4,4]);residency.pump();await io.finishAll();
  residency.focus([24,4]);
  deepEqual(residency.commit(3).added,[]);
  residency.close();
  ok(io.made.every(resource=>resource.disposed===1));
});

test('a failed or late replacement keeps the resident version; a refused commit publishes nothing',async()=>{
  const io=loader();
  // A replacement needs one free slot: both versions exist until the new one is published.
  const residency=createCellResidency({cellSize:SIZE,loadRadius:0,keepRadius:0,maxResident:2,prepare:io.prepare});
  residency.focus([0,0]);residency.pump();await io.finishAll();residency.commit(0);
  const original=io.made[0];
  deepEqual(residency.resident(),[{cell:[0,0],revision:0}]);
  // The source changes; the new version is corrupt.
  equal(residency.invalidate([0,0]),1);
  residency.pump();await flush();
  io.pending.splice(0)[0].fail('checksum mismatch');await flush();
  deepEqual(residency.commit(1),{tick:1,added:[],removed:[],failed:[{cell:[0,0],revision:1,reason:'checksum mismatch'}]});
  deepEqual(residency.resident(),[{cell:[0,0],revision:0}]);equal(original.disposed,0,'the old version is still in use');
  equal(residency.pump().loading,0,'a failed revision is not retried by itself');
  // A further change is prepared; while it is late, the old version stays.
  equal(residency.invalidate([0,0]),2);
  residency.pump();await flush();
  deepEqual(residency.commit(2).added,[]);equal(original.disposed,0);
  await io.finishAll();
  // The host refuses this tick: nothing is published and nothing is released.
  throws(()=>residency.commit(3,()=>{throw new Error('world refused the batch');}),/world refused/);
  deepEqual(residency.resident(),[{cell:[0,0],revision:0}]);equal(original.disposed,0);equal(io.made[1].disposed,0);
  // The same tick can be committed once the host accepts.
  let seen;
  const done=residency.commit(3,change=>{seen=change;});
  deepEqual(done.added,[{cell:[0,0],revision:2}]);
  equal(seen.added[0].replaces,original,'the host is shown what is being replaced');
  equal(original.disposed,1);equal(io.made[1].disposed,0);
  // Malformed loaders and options.
  const broken=createCellResidency({cellSize:1,loadRadius:0,maxResident:1,prepare:()=>({})});
  broken.focus([0,0]);broken.pump();await flush();
  deepEqual(broken.commit(0).failed.map(row=>row.reason),['prepare must return an object with dispose()']);
  for(const options of [{},{cellSize:0,loadRadius:1,maxResident:9,prepare(){}},{cellSize:1,loadRadius:1,maxResident:8,prepare(){}},
    {cellSize:1,loadRadius:2,keepRadius:1,maxResident:25,prepare(){}},{cellSize:1,loadRadius:1,maxResident:9},{cellSize:1,loadRadius:1,maxResident:9,maxLoading:0,prepare(){}}])
    throws(()=>createCellResidency(options),/cell residency/);
  throws(()=>residency.focus([0]),/focus/);throws(()=>residency.invalidate([.5,0]),/invalid cell/);
  residency.close();broken.close();
});

test('with the minimum budget, moving on retires the farthest spare cells until the focus is covered again',async()=>{
  const io=loader(), residency=createCellResidency({cellSize:SIZE,loadRadius:1,keepRadius:3,maxResident:9,maxLoading:9,prepare:io.prepare});
  residency.focus([4,4]);residency.pump();await io.finishAll();residency.commit(0);
  residency.focus([8,4]);
  let tick=1, blocked=residency.pump().blocked;
  equal(blocked,3,'the three new cells have no room yet');
  for(;tick<6&&cellsOf(residency.resident()).join(' ')!=='1,0 1,1 1,2 2,0 2,1 2,2 3,0 3,1 3,2';tick++){
    await io.finishAll();residency.commit(tick);residency.pump();
  }
  deepEqual(cellsOf(residency.resident()),['1,0','1,1','1,2','2,0','2,1','2,2','3,0','3,1','3,2']);
  ok(tick<=4,'covered again within three commits');
  equal(residency.stats().peakHeld,9,'never above the budget');
  residency.close();
});

const worldSource=()=>{
  const cells=[];
  for(let i=0;i<COLUMNS;i++)for(let j=0;j<ROWS;j++)cells.push([i,j]);
  return {format:'this.world/1',scene:{version:'2',nodes:[
    ...cells.map(cell=>({id:bodyOf(cell),position:[cell[0]*SIZE,.75,cell[1]*SIZE],primitive:{kind:'box',width:SIZE,height:.5,depth:SIZE}})),
    {id:'walker',position:[4,1,4],primitive:{kind:'sphere',radius:.3}}]},
    simulation:{actors:[{id:'walker',speed:3}],bodies:cells.map(cell=>({id:bodyOf(cell),mode:'fixed',activation:'streamed',shape:{kind:'box',halfExtents:[SIZE/2,.25,SIZE/2]}}))}};
};
// East along the middle row, a diagonal weave, then back west.
// It stays inside columns 1 to 6 and the middle row, so every cell it asks for
// exists: 0.45 of 3 m/s for 80 ticks is 1.8 m, and the row ends at 2 m.
const route=tick=>tick<300?[1,0]:tick<380?[.6,.45]:tick<460?[.6,-.45]:tick<820?[-1,0]:[0,0];

test('an actor crossing streamed cells moves exactly as on a fully loaded world',async t=>{
  const source=worldSource(), streamed=await createWorld(source), whole=await createWorld(source);
  t.after(()=>{streamed.dispose();whole.dispose();});
  const io=loader(), delay=12, due=[];
  const residency=createCellResidency({cellSize:SIZE,loadRadius:1,keepRadius:2,maxResident:15,maxLoading:3,prepare:io.prepare});
  t.after(()=>residency.close());
  const everything=source.simulation.bodies.map(body=>({body:body.id,atTick:0}));
  let published=0, retired=0, reborn=0, rays=0;
  const seenAlive=new Set(), seenGone=new Set();
  for(let tick=0;tick<880;tick++){
    const position=streamed.pose('walker').position;
    residency.focus([position[0],position[2]]);
    residency.pump();await flush();
    // The first neighbourhood is ready at once; later requests take `delay` ticks.
    if(tick===0)for(let round=0;round<3;round++){await io.finishAll();residency.pump();await flush();}
    for(const request of io.pending.splice(0))due.push({request,at:tick+delay});
    for(const row of due.filter(row=>row.at<=tick)){due.splice(due.indexOf(row),1);row.request.finish();}
    await flush();
    let receipt;
    residency.commit(tick,change=>{
      receipt=streamed.step([streamed.actor('walker').intent(route(tick),tick)],{
        spawns:change.added.filter(row=>!row.replaces).map(row=>({body:row.resource.body,atTick:tick})),
        despawns:change.removed.map(row=>({body:row.resource.body,atTick:tick}))});
      for(const row of change.added){published++;if(seenGone.has(row.resource.body))reborn++;seenAlive.add(row.resource.body);}
      for(const row of change.removed){retired++;seenGone.add(row.resource.body);}
    });
    const reference=whole.step([whole.actor('walker').intent(route(tick),tick)],tick===0?{spawns:everything}:{});
    deepEqual(receipt.events,reference.events,'tick '+tick);
    // Around the walker, including across the seams of its cell, queries agree.
    if(tick>0&&tick%15===0)for(const [dx,dz] of [[0,0],[2.2,0],[-2.2,0],[0,2.2],[0,-2.2],[2.2,2.2]]){
      const ray={origin:[position[0]+dx,4,position[2]+dz],direction:[0,-1,0],maxDistance:6};
      deepEqual(streamed.raycast(ray),whole.raycast(ray),`ray at tick ${tick} offset ${dx},${dz}`);
      rays++;
    }
  }
  const stats=residency.stats();
  ok(published>=20&&retired>=8&&reborn>=3,JSON.stringify({published,retired,reborn}));
  ok(stats.peakHeld<=15&&stats.peakLoading<=3&&stats.peakResident<=15,JSON.stringify(stats));
  ok(rays>300);
  equal(streamed.pose('walker').position[1],whole.pose('walker').position[1]);
  // Far from the walker the streamed world really is empty, unlike the whole one.
  const far={origin:[28,4,4],direction:[0,-1,0],maxDistance:6};
  equal(streamed.raycast(far),undefined);equal(whole.raycast(far).id,'cell-7-1');
  // The journal alone rebuilds the streamed world: births and removals are ordinary receipts.
  const cold=await createWorld(source);
  t.after(()=>cold.dispose());
  for(const row of streamed.journal())deepEqual(cold.step(row.commands,{spawns:row.spawns,despawns:row.despawns}),row);
  deepEqual(cold.checkpoint(),streamed.checkpoint());
  const restored=await createWorld(source,{snapshot:streamed.checkpoint()});
  t.after(()=>restored.dispose());
  deepEqual(restored.raycast({origin:streamed.pose('walker').position.map((v,i)=>i===1?4:v),direction:[0,-1,0],maxDistance:6}),
    streamed.raycast({origin:streamed.pose('walker').position.map((v,i)=>i===1?4:v),direction:[0,-1,0],maxDistance:6}));
});

test('controls: a loader that is too slow, or a hole left by a corrupt cell, makes the walker diverge',async t=>{
  const run=async({delay,corrupt})=>{
    const source=worldSource(), streamed=await createWorld(source), whole=await createWorld(source);
    t.after(()=>{streamed.dispose();whole.dispose();});
    const io=loader(), due=[];
    const residency=createCellResidency({cellSize:SIZE,loadRadius:1,keepRadius:2,maxResident:15,maxLoading:3,prepare:io.prepare});
    t.after(()=>residency.close());
    const everything=source.simulation.bodies.map(body=>({body:body.id,atTick:0}));
    let firstDifference, failures=[];
    for(let tick=0;tick<400&&firstDifference===undefined;tick++){
      const position=streamed.pose('walker').position;
      residency.focus([position[0],position[2]]);residency.pump();await flush();
      if(tick===0)for(let round=0;round<3;round++){await io.finishAll();residency.pump();await flush();}
      for(const request of io.pending.splice(0))due.push({request,at:tick+delay});
      for(const row of due.filter(row=>row.at<=tick)){
        due.splice(due.indexOf(row),1);
        if(corrupt&&row.request.cell.join(',')===corrupt)row.request.fail('corrupt cell');else row.request.finish();
      }
      await flush();
      let receipt;
      failures.push(...residency.commit(tick,change=>{
        receipt=streamed.step([streamed.actor('walker').intent([1,0],tick)],{
          spawns:change.added.map(row=>({body:row.resource.body,atTick:tick})),despawns:change.removed.map(row=>({body:row.resource.body,atTick:tick}))});
      }).failed);
      const reference=whole.step([whole.actor('walker').intent([1,0],tick)],tick===0?{spawns:everything}:{});
      if(JSON.stringify(receipt.events)!==JSON.stringify(reference.events))firstDifference={tick,x:reference.events[0].position[0]};
    }
    return {firstDifference,failures};
  };
  equal((await run({delay:12})).firstDifference,undefined,'baseline: no divergence');
  // The cell two ahead is asked for when the walker enters a cell and needed 80 ticks later.
  const slow=await run({delay:200});
  ok(slow.firstDifference&&slow.firstDifference.x>9.9&&slow.firstDifference.x<10.6,'walks off the loaded ground at the seam near x = 10: '+JSON.stringify(slow.firstDifference));
  const hole=await run({delay:12,corrupt:'4,1'});
  deepEqual(hole.failures,[{cell:[4,1],revision:0,reason:'corrupt cell'}]);
  ok(hole.firstDifference&&hole.firstDifference.x>13.9&&hole.firstDifference.x<14.6,'falls into the missing cell near x = 14: '+JSON.stringify(hole.firstDifference));
});

test('streamed bodies: source rules, generations, rebirth and forged checkpoints',async t=>{
  const source=worldSource(), world=await createWorld(source);
  t.after(()=>world.dispose());
  const cell='cell-1-1', ray={origin:[4,4,4],direction:[0,-1,0],maxDistance:6};
  equal(world.raycast(ray),undefined);
  deepEqual(world.step([],{spawns:[{body:cell,atTick:0}]}).spawned,[{id:cell,tick:1,position:[4,.75,4]}]);
  equal(world.raycast(ray).id,cell);
  throws(()=>world.step([],{spawns:[{body:cell,atTick:1}]}),/host spawn/,'already resident');
  throws(()=>world.step([],{despawns:[{body:cell,atTick:1,generation:0}]}),/stale body generation/);
  throws(()=>world.step([],{despawns:[{body:cell,atTick:1}],spawns:[{body:cell,atTick:1}]}),/host spawn/,'no same-tick replacement');
  const gone=world.step([],{despawns:[{body:cell,atTick:1,generation:1}]});
  deepEqual(gone.despawned.map(row=>[row.id,row.reason,row.tick]),[[cell,'host-request',2]]);
  equal(world.raycast(ray),undefined);equal(world.removal(cell).tick,2);
  const dead=world.checkpoint();
  deepEqual(world.step([],{spawns:[{body:cell,atTick:2}]}).spawned,[{id:cell,tick:3,position:[4,.75,4]}]);
  equal(world.removal(cell),undefined,'a returned body has no tombstone');
  throws(()=>world.step([],{despawns:[{body:cell,atTick:3,generation:1}]}),/stale body generation/,'the first life is over');
  const alive=world.checkpoint();
  deepEqual(alive.spawned,[{id:cell,tick:3}]);deepEqual(alive.despawned,[]);
  for(const [snapshot,expected] of [[dead,undefined],[alive,cell]]){
    const restored=await createWorld(source,{snapshot});
    t.after(()=>restored.dispose());
    equal(restored.raycast(ray)?.id,expected);
  }
  const forged=structuredClone(alive);forged.spawned[0].tick=9;
  await rejects(createWorld(source,{snapshot:forged}),/snapshot birth/);
  const ghost=structuredClone(dead);ghost.despawned=[];
  await rejects(createWorld(source,{snapshot:ghost}),/Snapshot body set/);
  // Source admission.
  const body=d=>d.simulation.bodies[0], node=d=>d.scene.nodes[0];
  for(const mutate of [d=>body(d).mode='dynamic',d=>body(d).mode='kinematic',d=>body(d).shape={kind:'sphere',radius:1},d=>node(d).primitive.width=3.9,
    d=>node(d).scale=2,d=>body(d).density=2,d=>body(d).sensor=true,d=>body(d).shape.halfExtents[1]=.3]){
    const altered=worldSource();mutate(altered);
    await rejects(createWorld(altered),/Streamed body requires a fixed solid/);
  }
  const slippery=worldSource();body(slippery).friction=.05;
  (await createWorld(slippery)).dispose();
  const jointed=worldSource();
  jointed.scene.nodes.push({id:'bob',position:[0,3,0],primitive:{kind:'sphere',radius:.2}});
  jointed.simulation.bodies.push({id:'bob',mode:'dynamic',shape:{kind:'sphere',radius:.2}});
  jointed.simulation.joints=[{a:'cell-0-0',b:'bob',anchorA:[0,2.25,0],anchorB:[0,0,0]}];
  await rejects(createWorld(jointed),/Invalid joint/);
  // The one-shot contract of host bodies is unchanged.
  const oneShot={format:'this.world/1',scene:{version:'2',nodes:[{id:'ball',position:[0,2,0],primitive:{kind:'sphere',radius:.2}}]},
    simulation:{bodies:[{id:'ball',mode:'dynamic',activation:'host',shape:{kind:'sphere',radius:.2}}]}};
  const once=await createWorld(oneShot);
  t.after(()=>once.dispose());
  once.step([],{spawns:[{body:'ball',atTick:0}]});once.step([],{despawns:[{body:'ball',atTick:1}]});
  throws(()=>once.step([],{spawns:[{body:'ball',atTick:2}]}),/host spawn/);
});
