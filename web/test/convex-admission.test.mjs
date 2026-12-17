import {deepEqual, equal} from 'node:assert/strict';
import {test} from 'node:test';
import {validateFixedConvexPoints as valid} from '../src/convex-admission.js';

const tet=[[0,0,0],[1,0,0],[0,1,0],[0,0,1]];
const rotated=([x,y,z])=>[3-y,1+x,z];

test('rotated volume and interior point accepted; input order and arrays unchanged',()=>{
  const points=Object.freeze(tet.map(rotated).map(Object.freeze)), before=structuredClone(points);
  equal(valid(points),true);
  equal(valid([...points].reverse()),true);
  equal(valid([...points,rotated([.2,.2,.2])]),true);
  deepEqual(points,before);
});
test('checks malformed, nonfinite, out-of-range and oversized inputs',()=>{
  for(const input of [null,tet.slice(1),[...tet,...Array(29).fill([.2,.2,.2])],
    ...[[0,0],[,0,1],[0,0,NaN],[0,0,Infinity],[0,0,100.1],[0,0,'1']].map(p=>[...tet.slice(0,3),p])]){
    equal(valid(input),false);
  }
});
test('rejects coplanar and collinear points and widths under the scale floor',()=>{
  // The pinned Rapier backend constructs a descriptor for this zero-volume set.
  equal(valid([[0,0,0],[1,0,0],[0,1,0],[1,1,0]]),false);
  equal(valid([[0,0,0],[1,0,0],[2,0,0],[3,0,0]]),false);
  equal(valid(tet.map(p=>p.map(v=>v*1e-5))),false);
  equal(valid([[0,0,0],[80,0,0],[0,80,0],[0,0,1e-4]]),false);
  equal(valid([[0,0,0],[80,0,0],[0,80,0],[0,0,.01]]),true);
});
test('refuses plane and duplicates after conversion to backend f32',()=>{
  const f64=[[0,0,64],[1,0,64],[0,1,64],[1,1,64.000001]];
  equal(f64[0][2]===f64[3][2],false);
  equal(Math.fround(f64[0][2]),Math.fround(f64[3][2]));
  equal(valid(f64),false);
  equal(valid([...tet,[1.00000001,0,0]]),false);
});
test('direct arrays use the bounded numeric indices, never caller-owned iterators',()=>{
  const doNotIterate=()=>{throw new Error('validator used caller iterator');};
  const points=tet.map(p=>Object.assign([...p],{[Symbol.iterator]:doNotIterate}));
  points[Symbol.iterator]=doNotIterate;
  equal(valid(points),true);
  const missing=[1,,0];
  missing[Symbol.iterator]=function*(){yield 1;yield 0;yield 0;};
  equal(valid([tet[0],missing,tet[2],tet[3]]),false);
  const badLength=new Proxy(points,{get(target,key,receiver){
    return key==='length'?'4':Reflect.get(target,key,receiver);
  }});
  equal(valid(badLength),false);
});
