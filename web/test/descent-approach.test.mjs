import test from 'node:test';
import assert from 'node:assert/strict';
import {setTimeout as wait} from 'node:timers/promises';
import {createApproach} from '../examples/descent/site-jobs.js';

function gatePromise(){
  let resolve;
  const promise=new Promise(done=>{resolve=done;});
  return {resolve,promise};
}

const first={lat:8,lon:-32},second={lat:8,lon:-31.9999};

test('an approach to the same location in another generation rebuilds the habitat',async()=>{
  const approach=createApproach(async site=>site);
  approach.anticipate(first);
  const site={...first,generation:2};
  assert.equal(await approach.take(site).promise,site);
});

test('a stopped reticle starts one build and an incoming flight adopts exactly that promise',async()=>{
  let calls=0,token;
  const gate=gatePromise();
  const approach=createApproach((_,signal)=>{
    calls++;
    token=signal;
    return gate.promise;
  },0);
  approach.anticipate(first);
  approach.anticipate({...first});
  await wait(5);
  assert.equal(calls,1);
  const trip=approach.take({...first});
  approach.cancel();
  assert.equal(trip.promise,gate.promise);
  assert.equal(trip.controller.signal,token);
  assert.equal(token.aborted,false);
  gate.resolve({});
  await trip.promise;
});

test('moving the aim aborts unfinished work and disposes a stale completion exactly once',async()=>{
  const finished=gatePromise(),jobs=[],disposed=[];
  const approach=createApproach(async(site,signal)=>{
    jobs.push({site,signal});
    if(site===first)await finished.promise;
    return {dispose:()=>disposed.push(site)};
  },0);
  approach.anticipate(first);
  await wait(5);
  const trip=approach.take(second);
  assert.equal(jobs[0].signal.aborted,true);
  assert.equal(jobs[1].signal.aborted,false);
  finished.resolve();
  await trip.promise;
  await wait(0);
  assert.deepEqual(disposed,[first]);
  approach.cancel();
  assert.deepEqual(disposed,[first]);
});

test('rapid gestures never start abandoned timers and a failed prediction can be retried',async()=>{
  const calls=[];
  const approach=createApproach(async site=>{
    calls.push(site);
    if(calls.length===1)throw Error('interrupted');
    return {dispose(){}};
  },0);
  approach.anticipate(first);
  approach.anticipate(second);
  await wait(5);
  assert.deepEqual(calls,[second]);
  await approach.take(second).promise;
  approach.anticipate(first);
  approach.cancel();
  await wait(5);
  assert.deepEqual(calls,[second,second]);
});
