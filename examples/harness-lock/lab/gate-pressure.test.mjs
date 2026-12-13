import assert from 'node:assert/strict';
import test from 'node:test';
import {compareGatePressure,DEFAULT_DATUM} from './gate-pressure.mjs';

const near=(actual,expected,tol=1e-10)=>assert.ok(Math.abs(actual-expected)<=tol,
  String(actual)+' vs '+String(expected));

test('coarse midpoint and exactly integrated pressure differ on a partly wet gate',()=>{
  const result=compareGatePressure({revision:'fixture-1',atTick:25});
  assert.equal(result.acceptance.accepted,true);
  assert.equal(result.acceptance.reason,'oracle-verified');
  assert.equal(result.atTick,25);
  // Separately computed analytic fixture values, in newtons.
  near(result.oracle.leftForceN,2336.1534);
  near(result.oracle.rightForceN,259.5726);
  near(result.oracle.netForceN,2076.5808);
  near(result.baseline.netForceN,2001.24);
  assert.ok(result.baseline.errorN>40);
  near(result.candidate.netForceN,2076.5808);
  assert.ok(result.candidate.errorN<1e-10);
  assert.ok(result.acceptance.errorImprovementN>40);
});

test('reject invalid unilateral pressure and a real but insufficient approximation',()=>{
  const mutation=compareGatePressure({revision:2,candidate:'invalid-negative'});
  assert.equal(mutation.acceptance.accepted,false);
  assert.equal(mutation.acceptance.reason,'negative-side-force');
  assert.ok(mutation.candidate.leftForceN<0);
  const approximate=compareGatePressure({revision:'coarse',candidate:'midpoint',baseline:'integrated'});
  assert.equal(approximate.candidate.admissible,true);
  assert.equal(approximate.acceptance.accepted,false);
  assert.equal(approximate.acceptance.reason,'oracle-error');
  // Refusal checks each side too; equal inaccurate forces cannot hide in net zero.
  const canceled=compareGatePressure({revision:3,candidate:'midpoint',datum:{leftDepth:.21,rightDepth:.21}});
  assert.equal(canceled.candidate.netForceN,0);
  assert.equal(canceled.acceptance.reason,'oracle-error');
  const dryMutation=compareGatePressure({revision:4,candidate:'invalid-negative',datum:{leftDepth:0,rightDepth:0}});
  assert.equal(dryMutation.acceptance.reason,'negative-side-force');
});

test('right head, dry limit, and mesh bounds preserve the pressure convention',()=>{
  for (const panelCount of [1,128]) {
    const options={revision:0,datum:{panelCount,leftDepth:0,rightDepth:1}};
    const r=compareGatePressure(options);
    near(r.candidate.leftForceN,0);
    near(r.candidate.netForceN,-5886);
    assert.equal(r.acceptance.accepted,true);
  }
  const equal=compareGatePressure({revision:5,datum:{leftDepth:1,rightDepth:1}});
  assert.equal(equal.candidate.netForceN,0);
  assert.equal(equal.acceptance.accepted,true);
});

test('reject malformed or excessive requests without executing arbitrary fields',()=>{
  for (const datum of [{leftDepth:Infinity},{gateHeight:0},{panelCount:129},{panelCount:1.2},
      {rightDepth:2},{gravity:NaN},{width:'1'},{extra:true},null,[]]) {
    assert.throws(()=>compareGatePressure({revision:0,datum}),/Invalid datum|Datum outside/);
  }
  assert.throws(()=>compareGatePressure({revision:'foo / bar'}),/revision/);
  assert.throws(()=>compareGatePressure({revision:0,atTick:-1}),/tick/);
  assert.throws(()=>compareGatePressure({revision:0,candidate:'eval'}),/Unknown pressure law/);
  assert.throws(()=>compareGatePressure({revision:0,baseline:'invalid-negative'}),/Unknown pressure law/);
  assert.throws(()=>compareGatePressure({revision:0,datum:{
    get gravity(){throw new Error('must not run');},
  }}),/Invalid datum field/);
});

test('receipt is immutable, deterministic and detached from caller-owned inputs',()=>{
  const datum={...DEFAULT_DATUM,leftDepth:0};
  const opts={revision:'r-17',atTick:1_000_000,datum};
  const a=compareGatePressure(opts);
  assert.deepEqual(a,JSON.parse(JSON.stringify(a)));
  assert.equal(JSON.stringify(a),JSON.stringify(compareGatePressure(opts)));
  assert.ok(Object.isFrozen(a)&&Object.isFrozen(a.acceptance)&&Object.isFrozen(a.datum));
  datum.leftDepth=.19;
  assert.equal(a.datum.leftDepth,0);
});

test('matching nonzero net force cannot hide equal unilateral errors',()=>{
  const datum={gateHeight:1.10,width:1.90,panelCount:4,leftDepth:.63,rightDepth:.355};
  for (const [leftDepth,rightDepth,sign] of [[datum.leftDepth,datum.rightDepth,1],[datum.rightDepth,datum.leftDepth,-1]]) {
    const report=compareGatePressure({revision:1,baseline:'integrated',candidate:'midpoint',datum:{...datum,leftDepth,rightDepth}});
    near(report.candidate.netForceN,sign*2524.4195625);
    near(report.candidate.netForceN,report.oracle.netForceN);
    near(report.oracle.leftForceN-report.candidate.leftForceN,59.6448);
    near(report.oracle.rightForceN-report.candidate.rightForceN,59.6448);
    assert.equal(report.candidate.admissible,true);
    assert.equal(report.acceptance.reason,'oracle-error');
  }
});
