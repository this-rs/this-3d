import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import './build-solver.mjs';

const {createMechanics,advanceInspectionFrame}=await import('./mechanics.js');

test('slow motion and step controls follow the same substeps as uninterrupted playback',()=>{
  const slow=createMechanics(),normal=createMechanics();
  slow.control('run');
  normal.control('run');
  for(let i=0;i<30;i++){
    const before=slow.seconds();
    slow.control('lift');
    assert.ok(slow.seconds()>before);
    normal.advance(slow.seconds()-before);
    assert.deepEqual(normal.state(),slow.state());
    assert.equal(slow.state().beats,i);
    assert.equal(slow.state().locked,false);
    // Both the preceding substep and the following 1.25 ms are observable.
    const prev=createMechanics().sample((slow.seconds()-1/9600)*60);
    assert.ok(prev.locked);
    slow.advance(.00125);
    for(let n=0;n<3;n++)normal.advance(1/2400);
    assert.deepEqual(normal.state(),slow.state());
  }
  for(const action of ['brake','reset']){
    slow.control(action);
    if(action==='reset')slow.control('empty');
    const frozen=slow.state(),time=slow.seconds();
    slow.control('lift');
    assert.equal(slow.seconds(),time);
    assert.deepEqual(slow.state(),frozen);
  }
});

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

for(const inspect of [false,true]){
  const mode=inspect?'escapement':'workshop';
  test('native Rust and WebAssembly match on all 288 '+mode+' frames',async()=>{
    const {stdout}=await promisify(execFile)('cargo',[
      'run','--locked','--quiet','-p','this-3d','--example','clockwork_trace','--','--'+mode
    ],{cwd:new URL('../../../',import.meta.url)});
    const rows=stdout.trim().split('\n');
    assert.equal(rows.length,288);
    const watch=createMechanics();
    watch.control(inspect?'run':'empty');
    let parked;
    for(const [i,row] of rows.entries()){
      if(inspect){
        if(i)advanceInspectionFrame(watch);
      }else{
        if(i)watch.advance(1/24);
        if(i===12||i===254)watch.control('wind');
        if(i===54||i===78)watch.control('brake');
      }
      const p=watch.state();
      const sample=[p.escape,p.balance,p.lever,p.beats,p.wind,p.energy,p.speed,+p.brake,+p.stopped,+p.locked];
      assert.deepEqual(sample,row.split(' ').map(Number),'frame '+i);
      if(inspect)continue;
      if(i===54)parked=p;
      if(i>54&&i<78)assert.deepEqual(p,parked);
      if(i===250)assert.ok(p.stopped&&!p.brake);
      if(i===287)assert.ok(!p.stopped&&p.beats>parked.beats);
    }
  });
}
