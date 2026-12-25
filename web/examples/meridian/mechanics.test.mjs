import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import './build-solver.mjs';

const {createMechanics}=await import('./mechanics.js');

test('backwards seeks replay, live camera changes do not reset the watch',()=>{
  const a=createMechanics(),b=createMechanics();
  const end=a.sample(720);
  assert.ok(end.beats>50);
  assert.deepEqual(a.sample(0),b.state());
  a.sample(606.25);
  assert.deepEqual(a.sample(720),end);
  a.control('run');
  assert.deepEqual(a.sample(0),{...end,live:true});
  assert.equal(b.state().beats,0);
  b.control('run');
  for(let i=0;i<12*144;i++)b.advance(1/144);
  assert.deepEqual(a.state(),b.state());
  a.control('reset');
  assert.deepEqual(a.state(),createMechanics().state());
});

test('native Rust and WebAssembly match on all 288 workshop frames',async()=>{
  const {stdout}=await promisify(execFile)('cargo',[
    'run','--locked','--quiet','-p','this-3d','--example','clockwork_trace'
  ],{cwd:new URL('../../../',import.meta.url)});
  const rows=stdout.trim().split('\n');
  assert.equal(rows.length,288);
  const watch=createMechanics();
  watch.control('empty');
  let parked;
  for(const [i,row] of rows.entries()){
    if(i)watch.advance(1/24);
    if(i===12||i===254)watch.control('wind');
    if(i===54||i===78)watch.control('brake');
    const p=watch.state();
    const sample=[p.escape,p.balance,p.lever,p.beats,p.wind,p.energy,p.speed,+p.brake,+p.stopped,+p.locked];
    assert.deepEqual(sample,row.split(' ').map(Number),'frame '+i);
    if(i===54)parked=p;
    if(i>54&&i<78)assert.deepEqual(p,parked);
    if(i===250)assert.ok(p.stopped&&!p.brake);
    if(i===287)assert.ok(!p.stopped&&p.beats>parked.beats);
  }
});
