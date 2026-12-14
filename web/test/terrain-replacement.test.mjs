import {test} from 'node:test';
import {equal,rejects,throws} from 'node:assert/strict';
import {createStagedReplacement as createReplacement} from '@this-rs/3d/staged-replacement';

function generation(){
  let tick=0,released=0;
  return {tick:()=>tick,step:()=>++tick,dispose:()=>released++,released:()=>released};
}

test('terrain stage stays hidden and commit returns a still-owned retired pair',async()=>{
  const active=generation(),next=generation();
  const host=createReplacement(active,async(_,tick)=>{equal(tick,0);return next;});
  await host.stage('candidate');
  equal(host.active(),active);
  const old=host.commit();
  equal(old,active);equal(old.released(),0);
  equal(host.active(),next);
  old.dispose();host.close();
  equal(old.released(),1);equal(next.released(),1);equal(host.active(),undefined);
});

test('terrain preparation rejects if the active generation advanced while awaiting',async()=>{
  const active=generation(),next=generation();
  let resolve;
  const waiting=new Promise(r=>{resolve=r;});
  const host=createReplacement(active,()=>waiting);
  const pending=host.stage('candidate');
  await rejects(host.stage('second'),/Already staging/);
  throws(()=>host.rollback(),/still preparing/);
  active.step();resolve(next);
  await rejects(pending,/became stale/);
  equal(next.released(),1);equal(active.released(),0);
  equal(host.active(),active);equal(host.active().step(),2);
  host.close();
});

test('pending rollback and stale commit dispose candidate only, exactly once',async()=>{
  const active=generation(),discard=generation(),stale=generation();
  const host=createReplacement(active,async candidate=>candidate);
  await host.stage(discard);equal(host.rollback(),true);equal(host.rollback(),false);
  await host.stage(stale);active.step();
  throws(()=>host.commit(),/became stale/);
  equal(discard.released(),1);equal(stale.released(),1);
  equal(active.released(),0);equal(host.active(),active);
  host.close();host.close();equal(active.released(),1);
});

test('active and retired aliases are rejected without taking or disposing ownership',async()=>{
  const active=generation(),next=generation();
  const host=createReplacement(active,async candidate=>candidate);
  await rejects(host.stage(active),/aliases/);
  equal(active.released(),0);equal(host.active(),active);
  await host.stage(next);equal(host.commit(),active);
  await rejects(host.stage(active),/aliases/);
  equal(active.released(),0);equal(next.released(),0);
  active.dispose();host.close();
  equal(active.released(),1);equal(next.released(),1);
});

test('failed revision read during commit releases the candidate exactly once',async()=>{
  const active=generation(),next=generation();
  const host=createReplacement(active,()=>next);
  await host.stage(null);
  active.tick=()=>{throw new Error('clock failed');};
  throws(()=>host.commit(),/clock failed/);
  equal(host.rollback(),false);equal(next.released(),1);equal(active.released(),0);
  host.close();equal(active.released(),1);
});
