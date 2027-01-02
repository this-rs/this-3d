import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createSessions} from '../examples/descent/relay-sessions.mjs';

function fixture(options){
  const closed=[];
  let serial=0;
  const sessions=createSessions(async()=>{
    const page=++serial;
    return {
      async evaluate(_,state){
        if(state.hold)await state.hold;
        if(state.fail)throw new Error('test failure');
        return {meta:page};
      },
      async close(){closed.push(page);},
    };
  },options);
  return {...sessions,closed};
}
test('a fourth visitor reclaims the oldest idle renderer without sharing camera state',async()=>{
  const pool=fixture();
  for(const id of ['a','b','c','a','d'])assert.equal((await pool.render({id})).status,200);
  assert.deepEqual(pool.closed,[2]);
  assert.equal((await pool.render({id:'c'})).meta,3);
  assert.equal((await pool.render({id:'a'})).meta,1);
  assert.equal((await pool.render({id:'b'})).meta,5);
  pool.close();
  assert.deepEqual(pool.closed,[2,4,3,1,5]);
});
test('in-flight frames remain protected and a busy pool recovers immediately',async()=>{
  const pool=fixture({limit:2});
  const wait=Promise.withResolvers();
  const a=pool.render({id:'a',hold:wait.promise}),b=pool.render({id:'b',hold:wait.promise});
  assert.equal((await pool.render({id:'b'})).status,429);
  assert.equal((await pool.render({id:'c'})).status,503);
  assert.deepEqual(pool.closed,[]);
  wait.resolve();
  await Promise.all([a,b]);
  assert.equal((await pool.render({id:'c'})).status,200);
  pool.close();
});
test('a released in-flight frame cannot overwrite its replacement',{timeout:1000},async()=>{
  const pool=fixture({limit:1});
  const wait=Promise.withResolvers();
  const a=pool.render({id:'a',hold:wait.promise});
  await new Promise(resolve=>setImmediate(resolve));
  pool.release('a');
  const next=await pool.render({id:'a'});
  assert.equal((await a).status,504);
  wait.resolve();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal((await pool.render({id:'a'})).meta,next.meta);
  pool.close();
  assert.deepEqual(pool.closed,[1,2]);
});
test('a late open is closed after the frame has already timed out',{timeout:1000},async()=>{
  const gate=Promise.withResolvers();
  let closed=0;
  const pool=createSessions(async()=>{
    await gate.promise;
    return {async close(){closed++;},async evaluate(){assert.fail('stale page');}};
  },{timeoutMs:10});
  assert.equal((await pool.render({id:'a'})).status,504);
  gate.resolve();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(closed,1);
  pool.close();
});
test('a page stalled during script injection is already owned by the pool',{timeout:1000},async()=>{
  const wait=Promise.withResolvers();
  const pool=fixture({timeoutMs:10,prepare:()=>wait.promise});
  assert.equal((await pool.render({id:'a'})).status,504);
  assert.deepEqual(pool.closed,[1]);
  wait.resolve();
  pool.close();
});
test('a hung draw cannot block the response or hold its slot past timeout',{timeout:1000},async()=>{
  const pool=fixture({limit:1,timeoutMs:10});
  const wait=Promise.withResolvers();
  assert.equal((await pool.render({id:'a',hold:wait.promise})).status,504);
  assert.deepEqual(pool.closed,[1]);
  assert.equal((await pool.render({id:'b'})).meta,2);
  wait.resolve();
  pool.close();
});
test('a spare is claimed exactly once and is discarded on disconnect',async()=>{
  const pool=fixture({limit:2});
  await pool.prime(async()=>{});
  assert.equal((await pool.render({id:'a'})).meta,1);
  await pool.prime(async()=>{});
  pool.close();
  assert.deepEqual(pool.closed.sort(),[1,2]);
  assert.equal((await pool.render({id:'b'})).meta,3);
  pool.close();
});
test('release while compiling a claimed spare closes it immediately',{timeout:1000},async()=>{
  const pool=fixture({limit:1});
  const started=Promise.withResolvers(),wait=Promise.withResolvers();
  const warming=pool.prime(()=>{started.resolve();return wait.promise;});
  await started.promise;
  const frame=pool.render({id:'a'});
  pool.release('a');
  assert.equal((await frame).status,504);
  assert.deepEqual(pool.closed,[1]);
  wait.resolve();
  await warming;
  assert.equal((await pool.render({id:'a'})).meta,2);
  pool.close();
});
test('a claimed spare failing to compile is replaced with a fresh page',async()=>{
  const pool=fixture();
  const warning=assert.rejects(pool.prime(async()=>{throw new Error('warmup');}),/warmup/);
  assert.equal((await pool.render({id:'a'})).meta,2);
  await warning;
  assert.deepEqual(pool.closed,[1]);
  pool.close();
});
test('idle expiry and renderer errors do not occupy a slot indefinitely',async()=>{
  const pool=fixture({limit:1,idleMs:20});
  await assert.rejects(pool.render({id:'a',fail:true}),/test failure/);
  assert.equal((await pool.render({id:'a'})).status,200);
  await new Promise(resolve=>setTimeout(resolve,40));
  assert.deepEqual(pool.closed,[1,2]);
  pool.close();
});
