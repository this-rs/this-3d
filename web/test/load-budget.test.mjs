import test from 'node:test';
import {deepEqual, equal, notDeepEqual, ok, throws, rejects} from 'node:assert/strict';
import {createWorld} from '@this-rs/3d/world';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {SCALES, corpusCounts, loadCorpus} from '../examples/load-budget/corpus.mjs';
import {AXES, COUNT, openLoad} from '../examples/load-budget/loads.mjs';
import {curveOf, gate, growth, judge, ledger, limitsOf, measureLoad, measureResidency, measureRun, middleOf, qualificationExit, readable, weigh, written} from '../examples/load-budget/measure.mjs';
import {runParallel} from '../examples/load-budget/parallel.mjs';
import {runPlan} from '../examples/load-budget/plan.mjs';
import {PROFILES} from '../examples/load-budget/profiles.mjs';

const named={profile:'synthetic clock, no hardware',fixedAt:'2026-12-21'};
// A clock that charges a scripted cost to each world step and nothing else.
function scripted(costOf){
  let time=0, steps=0;
  return {
    now:()=>time,
    wrap:create=>async(...args)=>{
      const world=await create(...args), step=world.step.bind(world);
      world.step=(...input)=>{const receipt=step(...input);time+=costOf(steps++);return receipt;};
      return world;
    },
  };
}

test('the corpus is reproducible and scales its parts together',()=>{
  deepEqual(SCALES,[1,2,4]);
  const base=corpusCounts(loadCorpus(1));
  deepEqual(base,{bodies:30,dynamic:24,sensors:2,actors:2});
  for(const scale of SCALES){
    const counts=corpusCounts(loadCorpus(scale));
    deepEqual(counts,{bodies:30*scale,dynamic:24*scale,sensors:2*scale,actors:2*scale});
    deepEqual(loadCorpus(scale),loadCorpus(scale));
  }
  notDeepEqual(loadCorpus(1,1),loadCorpus(1,2));
  for(const bad of [0,3,8,1.5,'2'])throws(()=>loadCorpus(bad),RangeError);
});

test('percentiles, spikes and the gate verdict follow an injected slowdown exactly',async t=>{
  const source=loadCorpus(1), budget={...named,p95Ms:2,p99Ms:2,maxMs:5};
  const steady=scripted(()=>1), book=ledger(createWorld);
  const calm=await measureRun({create:steady.wrap(book.create),source,ticks:200,warmup:20,now:steady.now});
  deepEqual((({p50,p95,p99,max,spikeCount,finalTick})=>({p50,p95,p99,max,spikeCount,finalTick}))(calm),
    {p50:1,p95:1,p99:1,max:1,spikeCount:0,finalTick:220});
  equal(gate({run:calm},budget,{matches:true}).verdict,'pass');
  // Every 12th steady tick costs 20 ms: 8% of samples, so p95 and p99 move.
  const slow=scripted(step=>step>=20&&step%12===0?20:1);
  const degraded=await measureRun({create:slow.wrap(book.create),source,ticks:200,warmup:20,now:slow.now});
  deepEqual((({p50,p95,p99,max,spikeCount})=>({p50,p95,p99,max,spikeCount}))(degraded),{p50:1,p95:20,p99:20,max:20,spikeCount:17});
  deepEqual(degraded.spikes[0],{tick:24,ms:20});
  const verdict=gate({run:degraded},budget);
  equal(verdict.verdict,'fail');
  deepEqual(verdict.checks.map(check=>[check.metric,check.verdict]),[['p95Ms','exceeded'],['p99Ms','exceeded'],['maxMs','exceeded']]);
  // One isolated spike leaves p95 alone and is still caught by the max and p99.5-style limit.
  const hiccup=scripted(step=>step===100?40:1);
  const once=await measureRun({create:hiccup.wrap(book.create),source,ticks:200,warmup:20,now:hiccup.now});
  deepEqual([once.p95,once.p99,once.max,once.spikeCount],[1,1,40,1]);
  deepEqual(gate({run:once},budget).checks.map(check=>check.verdict),['within','within','exceeded']);
  // Going over budget changes nothing in the simulation itself.
  equal(degraded.finalTick,calm.finalTick);equal(degraded.checkpointBytes,calm.checkpointBytes);
  equal(weigh({bytes:new Uint8Array(1000),list:[1,2],name:'é'}),1000+'{"list":[1,2],"name":"é"}'.length,'a byte weighs one');ok(calm.checkpointBytes<200_000);
  equal(book.live,0,'every measured world was released');equal(book.created,3);
  await rejects(measureRun({create:book.create,source,ticks:5}),RangeError);
});

test('measuring a world leaves its receipts identical to an unmeasured one',async t=>{
  const source=loadCorpus(1), walkers=source.simulation.actors.map(actor=>actor.id);
  const drive=(world,tick)=>walkers.map((id,n)=>world.actor(id).intent([Math.cos(tick/9+n)*.9,Math.sin(tick/9+n)*.9],world.tick));
  let journal;
  const capture=async(...args)=>{
    const world=await createWorld(...args), dispose=world.dispose.bind(world);
    world.dispose=()=>{journal=world.journal();return dispose();};
    return world;
  };
  const report=await measureRun({create:capture,source,ticks:60,warmup:10,drive});
  ok(report.p50>0&&report.p50<=report.p95&&report.p95<=report.p99&&report.p99<=report.max&&report.start>0&&report.first>0);
  const plain=await createWorld(source);
  t.after(()=>plain.dispose());
  for(let tick=0;tick<70;tick++)plain.step(drive(plain,tick));
  deepEqual(journal,plain.journal());
});

test('an unreleased world and a growing heap both fail the gate',async t=>{
  const source=loadCorpus(1), budget={...named,liveWorlds:0,heapGrowthPerCycle:1000};
  const clean=ledger(createWorld);
  let reading=5_000_000;
  const flat=await measureResidency({book:clean,source,cycles:6,ticks:5,heap:()=>reading});
  deepEqual(flat,{cycles:6,live:0,heapGrowthPerCycle:0});
  equal(gate({residency:flat},budget,{matches:true}).verdict,'pass');
  // Defect 1: every third world ignores dispose.
  const kept=[];
  let made=0;
  const leaky=ledger(async(...args)=>{
    const world=await createWorld(...args);
    if(++made%3===0){kept.push(world.dispose.bind(world));world.dispose=()=>{};}
    return world;
  });
  t.after(()=>kept.forEach(release=>release()));
  const leaking=await measureResidency({book:leaky,source,cycles:6,ticks:5,heap:()=>reading});
  equal(leaking.live,2);
  const failed=gate({residency:leaking},budget);
  equal(failed.verdict,'fail');
  deepEqual(failed.checks.find(check=>check.metric==='liveWorlds'),{metric:'liveWorlds',limit:0,value:2,verdict:'exceeded'});
  // Defect 2: 50 kB retained per cycle.
  const growing=await measureResidency({book:clean,source,cycles:6,ticks:5,heap:()=>(reading+=50_000)});
  equal(growing.heapGrowthPerCycle,50_000);
  equal(gate({residency:growing},budget).verdict,'fail');
  // Without a way to force collection the heap is not measured, so nothing qualifies.
  const blind=await measureResidency({book:clean,source,cycles:3,ticks:5});
  equal(blind.heapGrowthPerCycle,undefined);
  equal(gate({residency:blind},budget).verdict,'unqualified');
  await rejects(measureResidency({book:clean,source,cycles:1}),RangeError);
});

test('a budget cannot qualify without a named profile fixed in advance, and can always fail',()=>{
  const run={start:10,p95:1,p99:1.5,max:3};
  equal(gate({run},{...named,p95Ms:2},{matches:true}).verdict,'pass');
  equal(gate({run},{p95Ms:2},{matches:true}).verdict,'unqualified','no profile');
  equal(gate({run},{profile:'laptop',fixedAt:'2026-12-21',p95Ms:2},{matches:true}).verdict,'unqualified','profile too vague to name hardware');
  equal(gate({run},{profile:'synthetic clock, no hardware',fixedAt:'yesterday',p95Ms:2},{matches:true}).verdict,'unqualified');
  equal(gate({run},{...named},{matches:true}).verdict,'unqualified','no limit at all');
  equal(gate({run},{...named,p95Ms:2,liveWorlds:0},{matches:true}).verdict,'unqualified','a limit that was not measured');
  equal(gate({run},{p95Ms:.5}).verdict,'fail','an unnamed budget can still fail');
  equal(gate({run},{...named,p95Ms:2,maxMs:2.9}).verdict,'fail');
  equal(gate({run},{...named,startMs:10,p99Ms:1.5,maxMs:3},{matches:true}).verdict,'pass','limits are inclusive');
  for(const bad of [null,'budget'])throws(()=>gate({run},bad),TypeError);
  throws(()=>gate({run},{...named,p90Ms:1}),/unknown budget field p90Ms/);
  throws(()=>gate({run},{...named,p95Ms:-1}),RangeError);
  throws(()=>gate({run},{...named,p95Ms:NaN}),RangeError);
});

test('each axis multiplies one thing, opens the same each time and leaves nothing',async()=>{
  const book=ledger(createWorld), run=async(axis,scale,ticks=30)=>{
    const load=await openLoad(axis,scale,{make:book.create});
    for(let k=0;k<ticks;k++){load.tick();if(axis==='cells')await new Promise(done=>setImmediate(done));}
    const {world,worlds,people,held}=load, told={state:JSON.stringify((worlds?.map(({world})=>world)??(world?[world]:[])).map(one=>one.checkpoint())),live:book.live,tiles:held?.tiles,
      poses:people?.all.map(({pose})=>pose)};
    load.dispose();load.dispose();
    return {...told,left:held?.tiles??0};
  };
  deepEqual(Object.keys(AXES),['bodies','instances','rigs','cells','worlds']);
  for(const scale of SCALES){
    const [bodies,worlds,rigs]=[await run('bodies',scale),await run('worlds',scale),await run('rigs',scale)];
    deepEqual([bodies.live,worlds.live,rigs.live],[1,scale,0],'worlds at a time, at '+scale);
    equal(new Set(JSON.parse(worlds.state).map(one=>JSON.stringify(one))).size,scale,'each on its own');
    equal(rigs.poses.length,COUNT('rigs',scale));
    ok(rigs.poses.every(({pose})=>Object.keys(pose).length===64),'every bone of each');
  }
  for(const scale of [1,4]){
    const cells=await run('cells',scale);
    deepEqual([cells.tiles,cells.left],[COUNT('cells',scale),0],'the ground of '+scale+' travellers, then none');
  }
  equal(book.live,0);
  for(const axis of ['bodies','cells','worlds'])equal((await run(axis,2)).state,(await run(axis,2)).state,axis+' twice');
  equal(AXES.instances.drawn,true);
  for(const [axis,scale] of [['bodies',3],['ropes',1],['toString',1]])await rejects(openLoad(axis,scale),RangeError);
});

test('what a runtime takes to compile is told apart from what it goes on costing',async()=>{
  let time=0, closed=0;
  const load=cost=>async()=>{let tick=0;time+=70;return {tick(){time+=cost(tick++);},dispose(){closed++;}};}, now=()=>time;
  const warmed=await measureLoad({open:load(k=>k<40?5:1),ticks:100,warmup:40,now});
  deepEqual([warmed.start,warmed.first,warmed.early.p50,warmed.tick,warmed.spikes],[70,5,5,{p50:1,p95:1,p99:1,max:1},0]);
  // One in fifty is long: it moves the last hundredths and nothing before them.
  const rare=await measureLoad({open:load(k=>k%50===49?30:1),ticks:200,warmup:50,now});
  deepEqual([rare.tick,rare.spikes],[{p50:1,p95:1,p99:30,max:30},4]);
  await rejects(measureLoad({open:load(()=>{throw new Error('it broke');}),ticks:20,warmup:20,now}),/it broke/);
  equal(closed,3,'a load that breaks is closed as well');
  await rejects(measureLoad({open:load(()=>1),ticks:5,warmup:20,now}),RangeError);
});

test('a profile fails on one limit, and claims nothing that it has not measured or on another machine',()=>{
  const profile={name:'one',hardware:'a machine that is named',fixedAt:'2026-12-24',budget:{bodies:{4:{tick:{p95:6,p99:10}}},cycles:{worlds:0}}}, fine={bodies:{4:{tick:{p95:5,p99:10}}},cycles:{worlds:0}};
  deepEqual(limitsOf(profile.budget),[['bodies.4.tick.p95',6],['bodies.4.tick.p99',10],['cycles.worlds',0]]);
  equal(judge(fine,profile,{matches:true}).verdict,'pass');
  equal(judge(fine,profile,{matches:false}).verdict,'unqualified');
  const slow=judge({...fine,bodies:{4:{tick:{p95:6.1,p99:10}}}},profile,{matches:false});
  deepEqual([slow.verdict,slow.exceeded.map(({path,value})=>[path,value])],['fail',[['bodies.4.tick.p95',6.1]]],'over a limit wherever it ran');
  equal(judge({...fine,cycles:{worlds:1}},profile).verdict,'fail');
  for(const lacking of [{...fine,cycles:{}},{...fine,cycles:{worlds:null}},{...fine,cycles:{worlds:'unsupported'}}]){
    const told=judge(lacking,profile,{matches:true});
    deepEqual([told.verdict,told.missing],['unqualified',['cycles.worlds']]);
  }
  for(const change of [{hardware:'fast'},{fixedAt:undefined},{fixedAt:'today'},{name:undefined}])throws(()=>judge(fine,{...profile,...change}),/profile/);
  for(const budget of [{},{bodies:{}},{a:-1},{a:'6'},{a:NaN},null])throws(()=>limitsOf(budget),/budget/);
  // What stays after each cycle, once the first ones have filled what is filled once.
  equal(growth([900,400,300,300,300,300]),0);
  equal(growth([0,0,0,0,100,200,300,400]),100);
  deepEqual([growth([1,2,3]),growth([1,2,null,4])],[null,null]);
  deepEqual(curveOf({bodies:{1:{tick:{p50:2}},4:{tick:{p50:9},graphics:'unsupported'}},cells:{1:{tick:{p50:0}},4:{tick:{p50:1}}}},['bodies','cells','rigs']),{bodies:{tick:4.5}});
});

test('a report that was kept is judged again as it was, to the last figure', () => {
  const profile = {name: 'one', hardware: 'a machine that is named', fixedAt: '2026-12-24', budget: {rigs: {1: {tick: {p95: 1.5}}}, cycles: {heapGrowth: 60_000}}}, judged = report => judge(report, profile, {matches: true});
  for (const [p95, heapGrowth, verdict] of [[1.5004, 10, 'fail'], [1.5, 10, 'pass'], [1.4999999, -2.5, 'pass'], [NaN, 10, 'fail'], [Infinity, 10, 'fail'], [null, 10, 'unqualified']]) {
    const report = {rigs: {1: {tick: {p95}}}, cycles: {heapGrowth}}, told = judged(report); equal(told.verdict, verdict, String(p95));
    deepEqual(judged(JSON.parse(written(report))), told, `${p95}, once it was written and read`);
  }
  // What is printed for people is not for that: over its limit, it is printed as if it were not.
  equal(judged(JSON.parse(readable({rigs: {1: {tick: {p95: 1.5004}}}, cycles: {heapGrowth: 10}}))).verdict, 'pass');
});
test('the budgets of a server are all measured, and the gate sees a slow tick and a world that is kept',()=>{
  for(const [name,profile] of Object.entries(PROFILES)){
    equal(profile.name,name);ok(['headless','web','desktop'].includes(profile.kind)&&limitsOf(profile.budget).length>(name==='web-ci'?10:40)&&typeof profile.matches==='function',name);
    equal(judge({},profile).verdict,'unqualified',name+' claims nothing of nothing');
  }
  const run=(...args)=>{
    const {status,stdout,stderr}=spawnSync(process.execPath,['--expose-gc',fileURLToPath(new URL('../examples/load-budget/run.mjs',import.meta.url)),'--profile=headless-ci','--ticks=30',...args],{encoding:'utf8'});
    ok(stdout,stderr);
    return {status,...JSON.parse(stdout).verdict};
  };
  const kept=run('--fault=kept'), slow=run('--fault=slow','--axis=bodies,worlds');
  deepEqual([kept.status,kept.missing],[1,[]],'every limit is held to something');
  ok(kept.exceeded.some(({path,value})=>path==='cycles.worlds'&&value===4),JSON.stringify(kept.exceeded));
  equal(slow.status,1);
  for(const path of ['bodies.4.tick.p95','worlds.1.tick.p99'])ok(slow.exceeded.some(row=>row.path===path&&row.value>=25),path);
});

test('of three rounds the middle figure is told, whichever round it is of; one that is missing from a round is missing',()=>{
  const round=(p95,p99,graphics,start)=>({count:24,start,tick:{p50:1,p95,p99},graphics:graphics===undefined?'unsupported':{p50:graphics}});
  deepEqual(middleOf([round(2,30,3,900),round(9,4,5,80),round(3,5,4,90)]),round(3,5,4,90));
  deepEqual(middleOf([round(1,2,undefined,1),round(1,2,undefined,1),round(1,2,undefined,1)]).graphics,'unsupported');
  const {tick,start}=middleOf([round(1,2,3,4),{...round(1,2,3,4),tick:{p50:1,p99:2}},round(1,2,3,4)]);
  deepEqual([tick,start],[{p50:1,p95:null,p99:2},4]);
  equal(middleOf([7]),7);
});

test('the one frame that follows a sleep is told by the middle one of three sleeps, and what has to hold every time by the worst',async()=>{
  const nights=[[27.5,5,.1],[31.3,6,.2],[33.5,5,1.9]].map(([work,first,rush])=>({slept:4000,first,ticks:65,rush,work,tick:work/7,submit:work/4,after:{work:{p95:work/10}}})), calm={interval:{p50:16.7},work:{p95:2}};
  const bench={open:async()=>({}),close:async()=>({}),steady:async()=>calm,overload:async()=>({steps:5,frames:1}),sleep:async()=>nights.shift(),lose:async()=>({}),world:()=>({tick:0,checkpoint:''})};
  const {trouble:{sleep}}=await runPlan(bench,{axes:[],cycles:0,trouble:{}});
  deepEqual([sleep.work,sleep.first,sleep.rush,sleep.after.work.p95,sleep.each],[31.3,6,1.9,3.13,[27.5,31.3,33.5]]);
  equal(nights.length,0);
});

test('worlds in threads of their own are to the bit what each is alone, whoever stops or throws beside them',async()=>{
  const {differs,others,stopped,threw,runs,share,beyond}=await runParallel({threads:[1,2],ticks:120,warm:30,scale:1,cycles:4,repeat:1});
  deepEqual([differs,others,stopped,threw],[0,0,{stopped:true},{error:'a fault that nobody caught'}]);
  ok(runs[1].ticksASecond>0&&runs[2].p95>=runs[2].p50&&share[1]===1&&share[2]>0&&beyond[1]===1&&beyond[2]>0);
  // Worlds that wait for one another go no faster than one, on whatever machine. What a gate says of that is asked where nothing
  // else runs beside it: `load-profiles.mjs headless --fault=waiting --expect=fail`. That they are held to it is asked here, and
  // so is that they are held to what the machine gives.
  const {verdict,exceeded}=judge({parallel:{share:{2:1.03,4:1.14},beyond:{2:1.9,4:3.4}}},PROFILES['headless-ci']);
  deepEqual([verdict,exceeded.map(({path})=>path)],['fail',['parallel.share.2','parallel.share.4','parallel.beyond.2','parallel.beyond.4']]);
  const waiting=[{verdict,exceeded}],slow=[judge({bodies:{4:{tick:{p95:99}}}},PROFILES['headless-ci'])];
  deepEqual([waiting,slow].map(verdicts=>qualificationExit(verdicts,{qualify:true,expectedFault:'waiting'})),[0,1]);
});
