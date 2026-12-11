import test from 'node:test';
import {deepEqual,equal,rejects,throws} from 'node:assert/strict';
import {createAssetDecodePool} from '@this-rs/3d/scene-v2';
import {assetDecodeScheduler} from '../src/asset-decode-pool.js';

test('a host pool bounds concurrency, cancels waiting only and retains a running slot until settlement',async()=>{
  const pool=createAssetDecodePool({maxInFlight:1,maxQueued:1});
  const run=assetDecodeScheduler(pool),active=new AbortController(),queued=new AbortController();
  const stopped=new Error('running canceled'),removed=new Error('waiting canceled');
  let release,secondStarted=false;
  const first=run(async()=>{
    await new Promise(resolve=>{release=resolve;});
    active.signal.throwIfAborted();
  },active.signal);
  const waiting=run(()=>assertWaitingImpossible(),queued.signal);
  function assertWaitingImpossible(){throw new Error('Canceled waiter started');}
  deepEqual(pool.stats(),{active:1,queued:1});
  await rejects(run(()=>null),/Asset decode queue is full/);
  queued.abort(removed);
  await rejects(waiting,error=>error===removed);
  deepEqual(pool.stats(),{active:1,queued:0});
  const second=run(()=>{secondStarted=true;return 'next';});
  active.abort(stopped);
  equal(secondStarted,false);
  deepEqual(pool.stats(),{active:1,queued:1});
  release();
  await rejects(first,error=>error===stopped);
  equal(await second,'next');
  deepEqual(pool.stats(),{active:0,queued:0});
});

test('pools are independent and explicitly reject invalid capacities and foreign handles',async()=>{
  throws(()=>createAssetDecodePool({maxInFlight:9}),/Invalid asset decode pool capacity/);
  throws(()=>createAssetDecodePool({maxQueued:65}),/Invalid asset decode pool capacity/);
  throws(()=>assetDecodeScheduler({stats(){return {};}}),/Expected a host asset decode pool/);
  const a=createAssetDecodePool({maxInFlight:1,maxQueued:0}),b=createAssetDecodePool({maxInFlight:1,maxQueued:0});
  let release;
  const held=assetDecodeScheduler(a)(()=>new Promise(resolve=>{release=resolve;}));
  equal(await assetDecodeScheduler(b)(()=>42),42);
  await rejects(assetDecodeScheduler(a)(()=>null),/Asset decode queue is full/);
  release();await held;
  deepEqual(a.stats(),{active:0,queued:0});
});

test('two actual waiters enter in FIFO order even when the first waiter rejects',async()=>{
  const pool=createAssetDecodePool({maxInFlight:1,maxQueued:2}),run=assetDecodeScheduler(pool);
  const started=[];
  let release;
  const first=run(()=>{
    started.push('first');
    return new Promise(resolve=>{release=resolve;});
  });
  const failure=new Error('decoder failed');
  const second=run(()=>{started.push('second');throw failure;});
  const third=run(()=>{started.push('third');return 3;});
  deepEqual(pool.stats(),{active:1,queued:2});
  deepEqual(started,['first']);
  const rejected=rejects(second,error=>error===failure);
  release();await first;await rejected;
  equal(await third,3);
  deepEqual(started,['first','second','third']);
  deepEqual(pool.stats(),{active:0,queued:0});
});
