import test from 'node:test';
import {deepEqual, equal} from 'node:assert/strict';
import {steerAlong} from '@this-rs/3d/navigation';

const start={cell:[0,0],position:[0,0,0]};
const landing={cell:[1,0],position:[.1,1,0],link:0};
const goal={cell:[2,0],position:[.2,1,0]};
const waiting={move:[0,0],target:1,done:false,offPath:0,link:0};

test('a nearby final link waits for explicit advancement by the host',()=>{
  const path=[start,landing];
  deepEqual(steerAlong(path,start.position),waiting);
  deepEqual(steerAlong(path,landing.position,{target:1}),waiting);
  const completed=steerAlong(path,landing.position,{target:2});
  deepEqual(completed,{move:[0,0],target:2,done:true,offPath:0});
  deepEqual(steerAlong(path,landing.position,{target:completed.target}),completed);
});

test('a nearby intermediate link is not skipped by horizontal reach',()=>{
  const path=[start,landing,goal];
  deepEqual(steerAlong(path,start.position),waiting);
  const next=steerAlong(path,landing.position,{target:2,reach:.05});
  equal(next.target,2);
  equal(next.done,false);
  equal(next.link,undefined);
  deepEqual(next.move,[1,0]);
});
