import {deepEqual,equal,ok,throws} from 'node:assert/strict';
import test from 'node:test';
import {IDENTITY,applyDelta,rotate,solveAimIk,solveChainIk,solveTwoBoneIk,worldDeltaToLocal} from '@this-rs/3d/inverse-kinematics';
import {height,plantFoot} from '../examples/inverse-kinematics.mjs';

const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2]);
const leg=fields=>({root:[0,1,0],mid:[.1,.5,.05],tip:[0,0,0],target:[.3,.2,.1],...fields});
const refused=reason=>({name:'RangeError',message:'InverseKinematics: '+reason});

test('a two-bone chain reaches its target and keeps its bone lengths',()=>{
  const input=leg({pole:[0,0,1]}), solved=solveTwoBoneIk(input);
  ok(solved.reached);ok(distance(solved.tip,input.target)<1e-12);
  ok(Math.abs(distance(input.root,solved.mid)-distance(input.root,input.mid))<1e-12);
  ok(Math.abs(distance(solved.mid,solved.tip)-distance(input.mid,input.tip))<1e-12);
  ok(solved.mid[2]>0,'the middle joint bends toward the pole');
  deepEqual(solveTwoBoneIk(input),solved,'same inputs, same outputs');
});

test('weight blends from the animated pose to the solution',()=>{
  const input=leg({}), rest=solveTwoBoneIk({...input,weight:0}), half=solveTwoBoneIk({...input,weight:.5});
  deepEqual(rest.rootRotation,[0,0,0,1]);deepEqual(rest.mid,input.mid);deepEqual(rest.tip,input.tip);
  ok(rest.reached,'reached describes the full-weight solution');
  ok(distance(half.tip,input.target)>1e-3&&distance(half.tip,input.tip)>1e-3);
  ok(Math.abs(distance(half.mid,half.tip)-distance(input.mid,input.tip))<1e-12);
});

test('degenerate two-bone inputs have a defined result',()=>{
  const far=solveTwoBoneIk(leg({target:[9,9,9]}));
  equal(far.reached,false);ok(far.bend<1e-7);ok(Object.values(far).flat().every(v=>typeof v==='boolean'||Number.isFinite(v)));
  ok(Math.abs(distance([0,1,0],far.tip)-(distance([0,1,0],[.1,.5,.05])+distance([.1,.5,.05],[0,0,0])))<1e-12);
  const onRoot=solveTwoBoneIk(leg({target:[0,1,0]}));
  ok(Object.values(onRoot).flat().every(v=>typeof v==='boolean'||Number.isFinite(v)));
  const collinear=solveTwoBoneIk(leg({pole:[.3,-.8,.1]}));
  ok(collinear.reached,'a pole along the chain falls back to the animated bend');
  const limited=solveTwoBoneIk(leg({target:[0,.95,0],maxBend:1}));
  equal(limited.reached,false);ok(Math.abs(limited.bend-1)<1e-12);
});

test('refused inputs name their reason',()=>{
  throws(()=>solveTwoBoneIk(leg({mid:[0,1,0]})),refused('upper bone has zero length'));
  throws(()=>solveTwoBoneIk(leg({tip:[.1,.5,.05]})),refused('lower bone has zero length'));
  throws(()=>solveTwoBoneIk(leg({target:[NaN,0,0]})),refused('target must be finite and within the coordinate limit'));
  throws(()=>solveTwoBoneIk(leg({weight:2})),refused('weight must be within 0 and 1'));
  throws(()=>solveTwoBoneIk(leg({minBend:2,maxBend:1})),refused('bend limits must satisfy 0 <= minBend <= maxBend <= pi'));
  throws(()=>solveTwoBoneIk(leg({poel:[0,0,1]})),refused('unknown field poel'));
  throws(()=>solveAimIk({position:[0,0,0],rotation:IDENTITY,target:[1,0,0],up:[0,0,3]}),refused('forward and up are parallel'));
  throws(()=>solveAimIk({position:[0,0,0],rotation:[0,0,0,0],target:[1,0,0]}),refused('rotation has zero length'));
  throws(()=>solveChainIk({joints:[[0,0,0]],target:[1,0,0]}),refused('a chain has 2 to 32 joints'));
  throws(()=>solveChainIk({joints:[[0,0,0],[0,1,0]],target:[1,0,0],iterations:65}),refused('iterations must be within 1 and 64'));
});

test('an aim points the chosen axis, honours its limit and its weight',()=>{
  const input={position:[0,1.6,0],rotation:IDENTITY,target:[2,2.6,1],worldUp:[0,1,0]};
  const aimed=solveAimIk(input), wanted=[2/Math.sqrt(6),1/Math.sqrt(6),1/Math.sqrt(6)];
  ok(aimed.aimed);ok(distance(rotate(aimed.rotation,[0,0,1]),wanted)<1e-12);
  ok(Math.abs(rotate(aimed.rotation,[1,0,0])[1])<1e-12,'worldUp removes the roll');
  const limited=solveAimIk({...input,maxAngle:.2});
  ok(limited.clamped);equal(limited.aimed,false);
  ok(Math.abs(Math.acos(rotate(limited.rotation,[0,0,1])[2])-.2)<1e-12);
  deepEqual(solveAimIk({...input,weight:0}).delta,[0,0,0,1]);
  const onBone=solveAimIk({...input,target:[0,1.6,0]});
  equal(onBone.aimed,false);deepEqual(onBone.delta,[0,0,0,1]);
  const behind=solveAimIk({...input,target:[0,1.6,-3],worldUp:null});
  ok(distance(rotate(behind.rotation,[0,0,1]),[0,0,-1])<1e-12);
  ok(distance(rotate(behind.rotation,[0,1,0]),[0,1,0])<1e-12,'a half turn keeps the up axis');
});

test('a bounded chain reaches or reports its residual',()=>{
  const joints=[[0,0,0],[0,1,0],[0,2,0],[0,3,0]];
  const near=solveChainIk({joints,target:[1,1,1],iterations:32});
  ok(near.reached);ok(near.residual<=1e-4+1e-9);ok(near.iterations<=32);
  for(let i=0;i<3;i++)ok(Math.abs(distance(near.joints[i],near.joints[i+1])-1)<1e-12);
  const far=solveChainIk({joints,target:[9,0,0]});
  equal(far.reached,false);equal(far.iterations,0);ok(distance(far.joints[3],[3,0,0])<1e-12);
});

test('world deltas become local rotations parent first',()=>{
  const input=leg({pole:[0,0,1]}), solved=solveTwoBoneIk(input);
  // A rig under a turned pelvis; thigh and shin rest at identity under it, so
  // their animated world rotation is the pelvis rotation.
  const pelvis=[0,Math.SQRT1_2,0,Math.SQRT1_2], back=[0,-Math.SQRT1_2,0,Math.SQRT1_2];
  const upper=rotate(back,[.1,-.5,.05]), lower=rotate(back,[-.1,-.5,-.05]);
  const thighLocal=worldDeltaToLocal(pelvis,pelvis,solved.rootRotation);
  const thighWorld=applyDelta(solved.rootRotation,pelvis);
  const shinLocal=worldDeltaToLocal(thighWorld,pelvis,solved.midRotation);
  // Forward kinematics of the rig with the new local rotations.
  const mid=rotate(pelvis,rotate(thighLocal,upper)).map((v,i)=>v+input.root[i]);
  const shin=rotate(pelvis,rotate(thighLocal,rotate(shinLocal,lower)));
  ok(distance(mid,solved.mid)<1e-12);
  ok(distance(mid.map((v,i)=>v+shin[i]),solved.tip)<1e-12);
});

test('the example plants a foot on sloped ground',()=>{
  for(let step=0;step<8;step++){
    const {planted,tilted,soleUp,slope,animated}=plantFoot(step);
    ok(planted.reached);
    ok(Math.abs(planted.tip[1]-height(planted.tip[0],planted.tip[2])-.08)<1e-12);
    ok(Math.abs(planted.tip[0]-animated.foot[0])<1e-12);
    ok(planted.mid[0]>animated.foot[0]-.2,'the knee stays forward');
    ok(tilted.clamped||distance(soleUp,slope)<1e-12);
  }
});

test('aim normalizes finite quaternions whose squared norm overflows',()=>{
  for(const rotation of [[0,0,0,1e200],[Number.MAX_VALUE,0,0,Number.MAX_VALUE]]){
    const scale=Math.max(...rotation.map(Math.abs));
    for(const weight of [0,1]){
      const input={position:[0,0,0],target:[1,0,0],rotation,weight};
      const found=solveAimIk(input);
      deepEqual(found,solveAimIk({...input,rotation:rotation.map(x=>x/scale)}));
      ok(found.rotation.every(Number.isFinite));
      ok(Math.abs(Math.hypot(...found.rotation)-1)<1e-12);
    }
  }
});
