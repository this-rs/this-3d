import test from 'node:test';
import {deepEqual, equal, ok} from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const page=fileURLToPath(new URL('./fixtures/backend-objects.mjs',import.meta.url)), SMALL=['pointprojection','rotation','shape','vector'];
function told(mode){
  const {status,stdout,stderr}=spawnSync(process.execPath,[page,mode],{encoding:'utf8',timeout:120_000});
  equal(status,0,stderr);
  return JSON.parse(stdout);
}

test('whatever is asked of the physics backend is given back: ticks, questions, sizes, states restored fifteen hundred times',()=>{
  const {before,ticking,closed,restored,grown,vectorsPerTick,kinds,back}=told('counted');
  ok(back&&vectorsPerTick>20&&SMALL.every(kind=>kinds.includes(kind)),'everything was counted: '+vectorsPerTick+' vectors a tick');
  deepEqual(ticking,before,'a world holds what it held three hundred ticks before');
  deepEqual([...new Set(Object.values(ticking))],[1],'one of each: '+Object.keys(ticking));
  deepEqual([closed,restored,grown],[{},{},0]);
});

test('what is made at every tick is not told to the garbage collector; what holds a world is; the page keeps its own registry',()=>{
  const {kinds,vectorsPerTick,back,closed,restored}=told('alone');
  equal(back,true);
  deepEqual([kinds.filter(kind=>SMALL.includes(kind)),vectorsPerTick],[[],0]);
  ok(['rigidbodyset','colliderset','narrowphase','deserializedworld'].every(kind=>kinds.includes(kind)),String(kinds));
  deepEqual([closed,restored],[{},{}]);
});
