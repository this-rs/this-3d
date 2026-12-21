import test from 'node:test';
import {deepEqual, equal, notDeepEqual, ok, throws} from 'node:assert/strict';
import {createCellPublisher} from '@this-rs/3d/cell-publication';
import {createCellResidency} from '@this-rs/3d/cell-residency';
import {createWorld} from '@this-rs/3d/world';
import {SIZE, TICKS, bodyOf, cells, route, worldSource} from '../support/cell-world-fixture.mjs';

const flush=()=>new Promise(resolve=>setImmediate(resolve));
const keyOf=cell=>cell.join(',');
// A loader whose requests finish when the test says so. Each visual it makes is released at most once.
function loader(){
  const pending=[], made=[];
  return {pending,made,
    prepare(cell,{signal,revision}){
      return new Promise((resolve,reject)=>pending.push({cell,revision,signal,
        finish(){
          const visual={cell:keyOf(cell),revision,disposed:0};
          made.push(visual);
          resolve({visual,dispose(){if(visual.disposed++)throw new Error('released twice: '+visual.cell);}});
        },
        fail:reason=>reject(new Error(reason))}));
    }};
}
// A stage that records what is on it and refuses anything out of order.
function stage(){
  const on=new Map(), counts={show:0,swap:0,hide:0};
  return {on,counts,
    show(cell,visual){if(on.has(keyOf(cell)))throw new Error('shown twice');on.set(keyOf(cell),visual);counts.show++;},
    swap(cell,visual,previous){if(on.get(keyOf(cell))!==previous)throw new Error('swapped something else');on.set(keyOf(cell),visual);counts.swap++;},
    hide(cell,visual){if(on.get(keyOf(cell))!==visual)throw new Error('hid something else');on.delete(keyOf(cell));counts.hide++;}};
}
const options=(io,view)=>({cellSize:SIZE,loadRadius:1,keepRadius:2,maxResident:15,maxLoading:3,bodyOf,prepare:io.prepare,view});
const inWorld=world=>cells().filter(cell=>world.pose(bodyOf(cell))!==undefined).map(keyOf);
const percentile=(sorted,p)=>sorted[Math.min(sorted.length-1,Math.floor(p*sorted.length))];

// The whole journey: a walker crosses the strip, turns back, goes on, weaves and comes home, while the
// cells of the last column never arrive. `refresh` asks for a new revision of the walker's cell now and then.
async function journey(t,{refresh=0,check=true}={}){
  const source=worldSource(), streamed=await createWorld(source), whole=check?await createWorld(source):null;
  t.after(()=>{streamed.dispose();whole?.dispose();});
  const io=loader(), view=stage(), publisher=createCellPublisher(options(io,view));
  const everything=source.simulation.bodies.map(body=>({body:body.id,atTick:0}));
  const due=[], summaries=[], cost=[], plain=[];
  let rays=0, seams=0;
  for(let tick=0;tick<TICKS;tick++){
    const position=streamed.pose('walker').position, here=publisher.focus([position[0],position[2]]);
    if(refresh&&tick>0&&tick%refresh===0)publisher.invalidate(here);
    publisher.pump();await flush();
    // The first neighbourhood arrives at once; later requests take twelve ticks; the last column never comes.
    for(const request of io.pending.splice(0))due.push({request,at:request.cell[0]===7?Infinity:tick===0?0:tick+12});
    if(tick===0)for(let round=0;round<3;round++){
      for(const row of due.splice(0))row.request.finish();
      await flush();publisher.pump();await flush();
      for(const request of io.pending.splice(0))due.push({request,at:0});
    }
    for(const row of due.filter(row=>row.at<=tick)){due.splice(due.indexOf(row),1);row.request.finish();}
    await flush();
    const started=performance.now();
    const {receipt,...summary}=publisher.step(streamed,[streamed.actor('walker').intent(route(tick),tick)]);
    cost.push(performance.now()-started);
    summaries.push(summary);
    if(!check)continue;
    const before=performance.now();
    const reference=whole.step([whole.actor('walker').intent(route(tick),tick)],tick===0?{spawns:everything}:{});
    plain.push(performance.now()-before);
    // The walker moves exactly as on a world where everything is loaded.
    deepEqual(receipt.events,reference.events,'tick '+tick);
    // One set of cells: on stage, in the world, and in the publisher's own account.
    const onStage=[...view.on.keys()].sort(), collided=inWorld(streamed).sort();
    deepEqual(onStage,collided,'view and collision at tick '+tick);
    deepEqual(publisher.published().map(row=>keyOf(row.cell)).sort(),collided,'publication at tick '+tick);
    if(tick%10)continue;
    // On and across the seams of the walker's cell: its four edges, a centimetre either side of each, and its
    // four corners, where four cells meet. Where a cell is seen it bears, and nowhere else.
    const cx=here[0]*SIZE, cz=here[1]*SIZE, half=SIZE/2, probes=[[position[0],position[2]]];
    for(const side of [-1,1])for(const off of [-.01,0,.01]){probes.push([cx+side*(half+off),position[2]],[position[0],cz+side*(half+off)]);}
    for(const sx of [-1,1])for(const sz of [-1,1])probes.push([cx+sx*half,cz+sz*half]);
    for(const point of probes){
      const ray={origin:[point[0],4,point[1]],direction:[0,-1,0],maxDistance:6}, hit=streamed.raycast(ray);
      // The cells that share this point: one inside a cell, two on an edge, four on a corner.
      const sharing=[...new Set([[-.001,-.001],[-.001,.001],[.001,-.001],[.001,.001]].map(([ex,ez])=>keyOf(publisher.cellOf([point[0]+ex,point[1]+ez]))))];
      const seen=sharing.filter(key=>view.on.has(key));
      rays++;
      if(sharing.length>1)seams++;
      equal(hit!==undefined,seen.length>0,`seen and borne at tick ${tick}, point ${point}`);
      if(hit)ok(seen.includes(hit.id.slice(5).replace('-',',')),`the body that answers is one that is seen: ${hit.id} among ${seen}`);
      // Where every cell sharing the point is published, the streamed world answers as the whole one.
      if(seen.length===sharing.length)deepEqual(hit,whole.raycast(ray),`ray at tick ${tick}, point ${point}`);
    }
  }
  return {streamed,whole,io,view,publisher,summaries,cost,plain,rays,seams,source};
}

test('a journey with reversals and requests that never arrive: view, collision and queries agree at every tick and seam',async t=>{
  const run=await journey(t), stats=run.publisher.stats();
  ok(run.rays>=1500&&run.seams>=700,JSON.stringify({rays:run.rays,seams:run.seams}));
  console.log(run.rays+' rays, '+run.seams+' of them on a seam or a corner');
  // Cells came, left and came again; the three of the last column were asked for, never arrived, and were dropped.
  const added=run.summaries.flatMap(summary=>summary.added.map(row=>keyOf(row.cell))), removed=run.summaries.flatMap(summary=>summary.removed.map(keyOf));
  ok(added.length>=24&&removed.length>=9,JSON.stringify({added:added.length,removed:removed.length}));
  ok(new Set(added).size<added.length,'a cell that left was published again');
  ok(!added.some(key=>key.startsWith('7,')),'nothing of the last column was ever published');
  equal(stats.cancelled+stats.discarded,3,JSON.stringify(stats));
  deepEqual(run.io.pending.length,0);
  ok(stats.peakHeld<=15&&stats.peakLoading<=3&&stats.peakResident<=15,JSON.stringify(stats));
  // Far behind the walker the streamed world is empty, unlike the whole one.
  const far={origin:[28,4,4],direction:[0,-1,0],maxDistance:6};
  equal(run.streamed.raycast(far),undefined);equal(run.whole.raycast(far).id,'cell-7-1');
  deepEqual(run.publisher.takeFaults(),[]);

  // The same suite of transactions again gives the same publications, tick for tick…
  const again=await journey(t,{check:false});
  deepEqual(again.summaries,run.summaries);
  deepEqual(again.streamed.checkpoint(),run.streamed.checkpoint());
  // …and its journal alone rebuilds the world: births and removals are ordinary receipts.
  const cold=await createWorld(run.source);t.after(()=>cold.dispose());
  for(const row of run.streamed.journal())deepEqual(cold.step(row.commands,{spawns:row.spawns,despawns:row.despawns}),row);
  deepEqual(cold.checkpoint(),run.streamed.checkpoint());

  // Closing takes everything off stage and releases every visual exactly once.
  const before=run.view.on.size;
  ok(before>=9);
  run.publisher.close();
  equal(run.view.on.size,0);
  equal(run.view.counts.show,run.view.counts.hide);
  deepEqual(run.io.made.filter(visual=>visual.disposed!==1),[]);
  equal(run.io.made.length,stats.started-3,'every request but the three that never arrived made a visual');
  // What one tick of publication costs beside the step it wraps.
  const sorted=list=>[...list].sort((a,b)=>a-b), publish=sorted(run.cost), step=sorted(run.plain);
  console.log('publishing step: median '+percentile(publish,.5).toFixed(3)+' ms, p95 '+percentile(publish,.95).toFixed(3)+' ms, p99 '+percentile(publish,.99).toFixed(3)+
    ' ms, peak '+publish.at(-1).toFixed(3)+' ms; plain step of the whole world: median '+percentile(step,.5).toFixed(3)+' ms, p99 '+percentile(step,.99).toFixed(3)+
    ' ms; peak resident '+stats.peakResident+', peak held '+stats.peakHeld+', peak loading '+stats.peakLoading);
  ok(percentile(publish,.99)<100);
});

test('a corrupt or late replacement keeps the pair that is there; a step the world refuses publishes neither half',async t=>{
  const world=await createWorld(worldSource());t.after(()=>world.dispose());
  const io=loader(), view=stage(), publisher=createCellPublisher(options(io,view));
  const step=(commands=[])=>publisher.step(world,commands);
  const settle=async()=>{for(let round=0;round<4;round++){publisher.pump();await flush();for(const request of io.pending.splice(0))request.finish();await flush();}};
  publisher.focus([4,4]);await settle();
  // Everything is ready, but the world refuses this step: neither view nor collision appears, and the tick stands.
  throws(()=>step([{actor:'nobody',move:[1,0],observedAt:0}]));
  deepEqual([world.tick,view.on.size,inWorld(world),publisher.published()],[0,0,[],[]]);
  // The next step carries the same publication, whole.
  const first=step();
  equal(first.added.length,9);deepEqual([...view.on.keys()].sort(),inWorld(world).sort());equal(view.on.size,9);
  equal(first.receipt.spawned.length,9);
  const old=view.on.get('1,1');
  // A new revision that fails: reported, and the old visual and the body stay.
  equal(publisher.invalidate([1,1]),1);
  publisher.pump();await flush();
  io.pending.splice(0)[0].fail('corrupt cell');await flush();
  const failed=step();
  deepEqual(failed.failed.map(row=>[keyOf(row.cell),row.revision,row.reason]),[['1,1',1,'corrupt cell']]);
  deepEqual([failed.added,failed.removed,view.on.get('1,1'),failed.receipt.spawned,failed.receipt.despawned],[[],[],old,undefined,[]]);
  // A new revision that is late: fifty ticks pass with the old pair in place.
  equal(publisher.invalidate([1,1]),2);
  publisher.pump();await flush();
  const late=io.pending.splice(0)[0];
  for(let tick=0;tick<50;tick++){const quiet=step();deepEqual([quiet.added,quiet.removed],[[],[]]);}
  equal(view.on.get('1,1'),old);ok(world.pose('cell-1-1'));
  // It arrives: the view is swapped in one step, and the world is told nothing.
  late.finish();await flush();
  const swapped=step();
  deepEqual(swapped.added.map(row=>[keyOf(row.cell),row.revision]),[['1,1',2]]);
  deepEqual([swapped.receipt.spawned,swapped.receipt.despawned,view.counts.swap],[undefined,[],1]);
  equal(view.on.get('1,1').revision,2);equal(old.disposed,1);
  deepEqual(publisher.published().find(row=>keyOf(row.cell)==='1,1'),{cell:[1,1],revision:2,body:'cell-1-1'});
  // A view that throws is recorded, not thrown into the step: the cell is published and its collision is in the world.
  const broken=createCellPublisher(options(io,{...view,show(cell){if(keyOf(cell)==='5,1')throw new Error('no room on stage');}}));
  const other=await createWorld(worldSource());t.after(()=>other.dispose());
  broken.focus([20,4]);
  for(let round=0;round<4;round++){broken.pump();await flush();for(const request of io.pending.splice(0))request.finish();await flush();}
  const result=broken.step(other);
  equal(result.added.length,9);
  deepEqual(broken.takeFaults(),[{tick:0,cell:[5,1],call:'show',reason:'no room on stage'}]);
  deepEqual(broken.takeFaults(),[]);
  ok(other.pose('cell-5-1'));ok(broken.published().some(row=>keyOf(row.cell)==='5,1'));
  // Options out of contract.
  for(const bad of [null,{},{...options(io,view),bodyOf:'cell'},{...options(io,view),view:{show(){}}},{...options(io,view),prepare:null}])
    throws(()=>createCellPublisher(bad),TypeError);
  publisher.close();broken.close();
});

test('when only the level of detail changes, the view is swapped and the world never hears of it',async t=>{
  const steady=await journey(t,{check:false}), refreshed=await journey(t,{check:false,refresh:20});
  // The walker's cell is asked again every twenty ticks: its view changes many times…
  ok(refreshed.view.counts.swap>=30,'swaps: '+refreshed.view.counts.swap);
  equal(steady.view.counts.swap,0);
  ok([...refreshed.view.on.values()].some(visual=>visual.revision>0));
  notDeepEqual(refreshed.summaries,steady.summaries);
  // …and the world is the same world: receipt for receipt, byte for byte.
  deepEqual(refreshed.streamed.journal(),steady.streamed.journal());
  deepEqual(refreshed.streamed.checkpoint(),steady.streamed.checkpoint());
  // A replacement is never a birth or a removal.
  const replacements=refreshed.summaries.flatMap(summary=>summary.added.filter(row=>row.revision>0));
  ok(replacements.length>=30);
  equal(refreshed.streamed.journal().flatMap(row=>row.spawned??[]).length,steady.streamed.journal().flatMap(row=>row.spawned??[]).length);
  for(const run of [steady,refreshed]){
    run.publisher.close();
    deepEqual(run.io.made.filter(visual=>visual.disposed!==1),[]);
  }
});

test('waiting for a loading slot retires nothing; a new revision has a budget of its own',async()=>{
  const io=loader(), plain=()=>({cellSize:SIZE,loadRadius:1,keepRadius:3,maxResident:20,maxLoading:1,prepare:(cell,context)=>io.prepare(cell,context).then(made=>({...made.visual,dispose:made.dispose}))});
  const residency=createCellResidency(plain());
  const settle=async()=>{for(let round=0;round<12;round++){residency.pump();await flush();for(const request of io.pending.splice(0))request.finish();await flush();}};
  residency.focus([4,4]);await settle();
  equal(residency.commit(0).added.length,9);
  // One column east: three new cells, one loading slot, and room for all of them among the twenty cells allowed.
  residency.focus([8,4]);
  deepEqual(residency.pump(),{loading:1,ready:0,resident:9,blocked:2});
  await flush();
  // The column behind is spare, two cells away and inside the keep radius. Nothing asks for its place: it stays.
  deepEqual(residency.commit(1).removed,[]);
  equal(residency.resident().length,9);
  await settle();
  deepEqual([residency.commit(2).added.length,residency.resident().length],[3,12]);
  // A new revision of a resident cell: prepared beside the arrivals, counted apart, one at a time by default.
  residency.focus([12,4]);
  residency.invalidate([2,1]);residency.invalidate([3,1]);
  deepEqual(residency.pump(),{loading:2,ready:0,resident:12,blocked:3});
  await flush();
  deepEqual(io.pending.map(request=>[keyOf(request.cell),request.revision]).sort(),[['3,1',1],['4,0',0]].sort());
  for(const request of io.pending.splice(0))request.finish();
  await flush();
  const mixed=residency.commit(3);
  deepEqual(mixed.added.map(row=>[keyOf(row.cell),row.revision]),[['3,1',1],['4,0',0]]);
  deepEqual(mixed.removed,[],'neither the refresh nor the wait made a cell leave');
  ok(residency.stats().peakLoading<=2&&residency.stats().peakHeld<=20+1,JSON.stringify(residency.stats()));
  throws(()=>createCellResidency({...plain(),maxReplacing:0}),/invalid options/);
  residency.close();
  deepEqual(io.made.filter(visual=>visual.disposed!==1),[]);
});
