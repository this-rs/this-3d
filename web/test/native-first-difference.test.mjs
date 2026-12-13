import test from 'node:test';
import {deepEqual,equal,ok} from 'node:assert/strict';
import {firstNativeDifference} from './support/native-trace-comparison.mjs';

const context={fixture:'independent-boundary',reference:'expected',candidate:'mutant'};
const make=()=>({format:'this-3d.native-conformance/1',frames:[
  {tick:1,poses:[{id:'sample',position:[0,0,0],rotation:[0,0,0,1]}],despawned:[]},
  {tick:2,poses:[{id:'sample',position:[0,0,0],rotation:[0,0,0,1]}],despawned:[]},
]});
function nextUp(x){
  const bits=new DataView(new ArrayBuffer(8));
  bits.setFloat64(0,x);
  bits.setBigUint64(0,bits.getBigUint64(0)+1n);
  return bits.getFloat64(0);
}

test('portable vector boundary admits exactly the tolerance and rejects next representable number',()=>{
  const a=make(),b=make(),tol=2e-5;
  b.frames[1].poses[0].position[1]=tol;
  equal(firstNativeDifference(a,b,context),null);
  const x=nextUp(tol);
  b.frames[1].poses[0].position[1]=x;
  deepEqual(firstNativeDifference(a,b,context),{
    ...context,tick:2,entity:'sample',path:'frames[1].poses[0].position[1]',
    kind:'tolerance',expected:0,actual:x,vectorPath:'frames[1].poses[0].position',
    error:x,tolerance:tol,candidateSign:1,
  });
  // Each component is individually below tolerance, but the vector exceeds it.
  b.frames[1].poses[0].position=[1.5e-5,1.5e-5,0];
  const d=firstNativeDifference(a,b,context);
  equal(d.kind,'tolerance');equal(d.path,'frames[1].poses[0].position[0]');
  ok(d.error>tol);
});

test('same-runtime diagnostics do not apply portable pose tolerances or quaternion sign equivalence',()=>{
  const a=make(),b=make();
  b.frames[0].poses[0].rotation=[0,0,0,-1];
  b.frames[1].poses[0].position[2]=1e-10;
  equal(firstNativeDifference(a,b,context),null);
  const d=firstNativeDifference(a,b,{...context,mode:'same-runtime'});
  equal(d.tick,1);equal(d.path,'frames[0].poses[0].rotation[3]');equal(d.kind,'exact');
});

test('a nested discrete mutation points at the first differing tick and key',()=>{
  const a=make(),b=make();
  a.frames[0].sensorEvents=[{id:'entity',generation:3}];
  b.frames[0].sensorEvents=[{id:'entity',generation:4}];
  b.frames[1].tick=3; // Must not mask the earlier lifecycle event.
  const d=firstNativeDifference(a,b,context);
  deepEqual(d,{...context,tick:1,entity:null,path:'frames[0].sensorEvents[0].generation',
    kind:'exact',expected:3,actual:4});
});

test('malformed or over-budget traces report without dumping unbounded values',()=>{
  const a=make(),b=make();
  b.frames[0].poses[0].position[0]=NaN;
  equal(firstNativeDifference(a,b,context).kind,'non-finite');
  a.frames=new Array(3601);b.frames=new Array(3601);
  deepEqual(firstNativeDifference(a,b,context).actual,{type:'array',length:3601});
});

test('matching but foreign trace versions do not make a valid portable comparison',()=>{
  const a=make(),b=make();
  a.format=b.format='this-3d.native-conformance/99';
  deepEqual(firstNativeDifference(a,b,context),{
    ...context,tick:null,entity:null,path:'format',kind:'unsupported',
    expected:'this-3d.native-conformance/1',actual:'this-3d.native-conformance/99',
  });
});
