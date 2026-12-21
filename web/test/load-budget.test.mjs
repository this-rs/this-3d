import test from 'node:test';
import {deepEqual, equal, notDeepEqual, ok, throws, rejects} from 'node:assert/strict';
import {createWorld} from '@this-rs/3d/world';
import {SCALES, corpusCounts, loadCorpus} from '../examples/load-budget/corpus.mjs';
import {gate, ledger, measureResidency, measureRun} from '../examples/load-budget/measure.mjs';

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
  equal(gate({run:calm},budget).verdict,'pass');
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
  equal(gate({residency:flat},budget).verdict,'pass');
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
  equal(gate({run},{...named,p95Ms:2}).verdict,'pass');
  equal(gate({run},{p95Ms:2}).verdict,'unqualified','no profile');
  equal(gate({run},{profile:'laptop',fixedAt:'2026-12-21',p95Ms:2}).verdict,'unqualified','profile too vague to name hardware');
  equal(gate({run},{profile:'synthetic clock, no hardware',fixedAt:'yesterday',p95Ms:2}).verdict,'unqualified');
  equal(gate({run},{...named}).verdict,'unqualified','no limit at all');
  equal(gate({run},{...named,p95Ms:2,liveWorlds:0}).verdict,'unqualified','a limit that was not measured');
  equal(gate({run},{p95Ms:.5}).verdict,'fail','an unnamed budget can still fail');
  equal(gate({run},{...named,p95Ms:2,maxMs:2.9}).verdict,'fail');
  equal(gate({run},{...named,startMs:10,p99Ms:1.5,maxMs:3}).verdict,'pass','limits are inclusive');
  for(const bad of [null,'budget'])throws(()=>gate({run},bad),TypeError);
  throws(()=>gate({run},{...named,p90Ms:1}),/unknown budget field p90Ms/);
  throws(()=>gate({run},{...named,p95Ms:-1}),RangeError);
  throws(()=>gate({run},{...named,p95Ms:NaN}),RangeError);
});
