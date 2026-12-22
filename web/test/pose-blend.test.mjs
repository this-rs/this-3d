import test from 'node:test';
import {deepEqual, equal, ok, throws} from 'node:assert/strict';
import {blendPoses, blendSpace1D, rootMotionDelta, sampleRootTrack, slerpRotation, withoutRootMotion} from '@this-rs/3d/pose-blend';
import {rotate, solveTwoBoneIk} from '@this-rs/3d/inverse-kinematics';
import {createWorld} from '@this-rs/3d/world';
import {MOTION_STEP} from '@this-rs/3d/motion';

// A planar two-bone leg hanging along -Y, plus an arm. Rotations about Z.
const L1=.5, L2=.4;
const about=(axis,angle)=>{const s=Math.sin(angle/2),n=Math.hypot(...axis);return [axis[0]*s/n,axis[1]*s/n,axis[2]*s/n,Math.cos(angle/2)];};
const z=angle=>about([0,0,1],angle);
const pose=(hip,knee,arm=0,root=[0,.9,0])=>({hips:{position:root,rotation:[0,0,0,1]},thigh:{rotation:z(hip)},shin:{rotation:z(knee)},arm:{rotation:z(arm)}});
const multiply=([ax,ay,az,aw],[bx,by,bz,bw])=>[aw*bx+ax*bw+ay*bz-az*by,aw*by-ax*bz+ay*bw+az*bx,aw*bz+ax*by-ay*bx+az*bw,aw*bw-ax*bx-ay*by-az*bz];
// Forward kinematics on plain numbers; independent of the blend code.
const leg=p=>{
  const root=p.hips.position, mid=rotate(p.thigh.rotation,[0,-L1,0]).map((v,i)=>v+root[i]);
  const tip=rotate(multiply(p.thigh.rotation,p.shin.rotation),[0,-L2,0]).map((v,i)=>v+mid[i]);
  return {root,mid,tip};
};
const analyticTip=(hip,knee,root=[0,.9,0])=>[root[0]+L1*Math.sin(hip)+L2*Math.sin(hip+knee),root[1]-L1*Math.cos(hip)-L2*Math.cos(hip+knee),root[2]];
const close=(a,b,tolerance=1e-12)=>a.every((v,i)=>Math.abs(v-b[i])<=tolerance);
const angleOf=q=>2*Math.atan2(q[2],q[3]);

test('two clips blended on a two-bone rig land on the analytic foot position',()=>{
  const walk=pose(.5,-.9,.3), idle=pose(-.1,-.2,-.4);
  for(const weight of [0,.25,.5,.8,1]){
    const out=blendPoses(idle,[{pose:walk,weight}]);
    const hip=-.1+(.5+.1)*weight, knee=-.2+(-.9+.2)*weight;
    ok(close(leg(out).tip,analyticTip(hip,knee),1e-12),'weight '+weight);
    ok(Math.abs(angleOf(out.arm.rotation)-(-.4+.7*weight))<1e-12);
    ok(Math.abs(Math.hypot(...out.thigh.rotation)-1)<1e-15);
  }
  // A scale error in the weight is visible in the foot position.
  ok(!close(leg(blendPoses(idle,[{pose:walk,weight:.5}])).tip,analyticTip(-.1+.6*.55,-.2-.7*.55),1e-3));
  // Inputs are not modified and outputs are detached.
  const before=structuredClone(idle), out=blendPoses(idle,[{pose:walk,weight:.5}]);
  out.hips.position[0]=9;deepEqual(idle,before);
  const identity=blendPoses(idle);deepEqual(identity,idle);
  identity.thigh.rotation[0]=1;deepEqual(idle,before);
});

test('a masked layer moves only its bones, and masking a bone changes the measured foot',()=>{
  const base=pose(.2,-.4,0), wave=pose(1.1,-1.3,1.2);
  const upper=blendPoses(base,[{pose:wave,weight:1,mask:{arm:1}}]);
  deepEqual(upper.thigh,base.thigh);deepEqual(upper.shin,base.shin);deepEqual(upper.hips,base.hips);
  ok(Math.abs(angleOf(upper.arm.rotation)-1.2)<1e-12);
  ok(close(leg(upper).tip,analyticTip(.2,-.4)),'legs are bit-for-bit those of the base');
  const half=blendPoses(base,[{pose:wave,weight:.5,mask:{arm:1,thigh:.5}}]);
  ok(Math.abs(angleOf(half.thigh.rotation)-(.2+.9*.25))<1e-12,'layer weight × mask weight');
  ok(Math.abs(angleOf(half.arm.rotation)-.6)<1e-12);
  // Unmasking the thigh must move the foot by the analytic amount.
  const full=blendPoses(base,[{pose:wave,weight:1,mask:{arm:1,thigh:1}}]);
  ok(close(leg(full).tip,analyticTip(1.1,-.4)));
  ok(Math.hypot(...leg(full).tip.map((v,i)=>v-leg(upper).tip[i]))>.3);
  // Layers apply in order: a later full-weight layer wins on its mask.
  const stacked=blendPoses(base,[{pose:wave,weight:1},{pose:pose(-.3,0,0),mask:{thigh:1}}]);
  ok(Math.abs(angleOf(stacked.thigh.rotation)+.3)<1e-12&&Math.abs(angleOf(stacked.shin.rotation)+1.3)<1e-12);
});

test('opposite-sign quaternions are one rotation: no flip, no collapse, continuous output',()=>{
  const from=z(.3), to=z(2.2), negated=to.map(v=>-v);
  deepEqual(slerpRotation(from,negated,.5),slerpRotation(from,to,.5));
  ok(Math.abs(angleOf(slerpRotation(from,negated,.5))-1.25)<1e-12,'shortest arc, not the 4D chord through zero');
  // The naive 4D midpoint of q and -q has zero length.
  ok(Math.hypot(...to.map((v,i)=>(v+negated[i])/2))<1e-15);
  ok(Math.abs(Math.hypot(...slerpRotation(to,negated,.5))-1)<1e-15);
  // A clip whose keys alternate in sign, blended frame by frame.
  let previous, worst=0;
  const step=2.8*Math.PI/119;
  for(let frame=0;frame<120;frame++){
    const q=z(frame*step), source=frame%2?q.map(v=>-v):q;
    const out=blendPoses({bone:{rotation:[0,0,0,1]}},[{pose:{bone:{rotation:source}},weight:1}],previous?{previous}:{});
    if(previous)worst=Math.max(worst,Math.hypot(...out.bone.rotation.map((v,i)=>v-previous.bone.rotation[i])));
    ok(Math.abs(Math.abs(out.bone.rotation[3])-Math.abs(Math.cos(frame*step/2)))<1e-12);
    previous=out;
  }
  // Consecutive outputs differ by the chord of half the frame angle only.
  ok(Math.abs(worst-2*Math.sin(step/4))<1e-9,`largest frame-to-frame step ${worst}`);
  // Without `previous` the alternating input would flip sign every frame.
  const flipped=blendPoses({bone:{rotation:z(3.5)}},[{pose:{bone:{rotation:z(3.5).map(v=>-v)}},weight:1}]);
  ok(flipped.bone.rotation[3]*z(3.5)[3]>0,'a full-weight layer of -q keeps the sign of the base');
});

test('a one-axis blend space interpolates between neighbours and clamps at its ends',()=>{
  const samples=[{at:0,pose:pose(0,0)},{at:1.5,pose:pose(.4,-.6)},{at:4,pose:pose(.9,-1.4)}];
  const at=(value,hip,knee)=>ok(close(leg(blendSpace1D(samples,value).pose).tip,analyticTip(hip,knee)),'speed '+value);
  at(0,0,0);at(.75,.2,-.3);at(1.5,.4,-.6);at(2.75,.65,-1);at(4,.9,-1.4);at(-3,0,0);at(9,.9,-1.4);
  deepEqual((({lower,upper,weight})=>({lower,upper,weight}))(blendSpace1D(samples,2.75)),{lower:1,upper:2,weight:.5});
  throws(()=>blendSpace1D([samples[1],samples[0]],1),/strictly increasing/);
  throws(()=>blendSpace1D([samples[0],{at:1,pose:{thigh:{rotation:z(0)}}}],.5),/same bones/);
  throws(()=>blendSpace1D([],1),RangeError);throws(()=>blendSpace1D(samples,NaN),RangeError);
});

test('the blended foot is planted by two-bone IK, and an unreachable target stays bounded',()=>{
  const blended=blendPoses(pose(-.1,-.2),[{pose:pose(.5,-.9),weight:.6}]);
  const joints=leg(blended), target=[.15,.12,0];
  const solved=solveTwoBoneIk({...joints,target});
  equal(solved.reached,true);
  ok(close(solved.tip,target,1e-9));
  ok(Math.abs(Math.hypot(...solved.mid.map((v,i)=>v-joints.root[i]))-L1)<1e-9,'bone lengths are those of the blended pose');
  const far=solveTwoBoneIk({...joints,target:[3,.9,0]});
  equal(far.reached,false);
  ok(Math.abs(far.residual-(3-(L1+L2)))<1e-9);
  ok(Math.hypot(...far.tip.map((v,i)=>v-joints.root[i]))<=L1+L2+1e-9);
});

const track={loop:true,keys:[{tick:0,position:[0,.9,0]},{tick:30,position:[.6,.95,0]},{tick:60,position:[.9,.9,0]}]};
test('root motion is an accumulated output; the in-place pose keeps the root still',()=>{
  // Piecewise-linear oracle with whole cycles of 0.9 m added.
  const expected=tick=>{const cycles=Math.floor(tick/60), t=tick%60;
    return [cycles*.9+(t<=30?.6*t/30:.6+.3*(t-30)/30),.9+(t<=30?.05*t/30:.05*(60-t)/30),0];};
  for(const tick of [0,1,29,30,31,59,60,61,150,600,6001])ok(close(sampleRootTrack(track,tick).position,expected(tick),1e-9),'tick '+tick);
  // Per-tick deltas sum to the direct displacement across loop seams.
  const sum=[0,0,0];
  for(let tick=0;tick<200;tick++)rootMotionDelta(track,tick,tick+1).forEach((v,i)=>{sum[i]+=v;});
  ok(close(sum,expected(200).map((v,i)=>v-expected(0)[i]),1e-9));
  ok(close(rootMotionDelta(track,59,61),[.9+.02-.89,0,0],1e-9),'no backward jump at the loop seam');
  deepEqual(sampleRootTrack({...track,loop:false},500).position,[.9,.9,0],'a non-looping clip holds its last key');
  const moving={...pose(.2,-.4),hips:{position:sampleRootTrack(track,45).inClip,rotation:[0,0,0,1]}};
  const still=withoutRootMotion(moving,'hips',track);
  deepEqual(still.hips.position,[0,.9,0]);deepEqual(still.thigh,moving.thigh);
  equal(moving.hips.position[0],.75);
  for(const bad of [{keys:[{tick:0,position:[0,0,0]}]},{keys:[{tick:1,position:[0,0,0]},{tick:2,position:[0,0,0]}]},
    {keys:[{tick:0,position:[0,0,0]},{tick:0,position:[1,0,0]}]},{keys:[{tick:0,position:[0,0,NaN]},{tick:2,position:[0,0,0]}]},
    {keys:[{tick:0,position:[0,0,0]},{tick:2.5,position:[0,0,0]}]},{...track,speed:2}])
    throws(()=>sampleRootTrack(bad,0),RangeError);
  throws(()=>sampleRootTrack(track,-1),RangeError);throws(()=>sampleRootTrack(track,.5),RangeError);
  throws(()=>rootMotionDelta(track,5,4),RangeError);throws(()=>withoutRootMotion(moving,'tail',track),/unknown root bone/);
});

test('root motion submitted as an actor command meets a wall; the visual blend never changes a receipt',async t=>{
  const speed=2, source={format:'this.world/1',scene:{version:'2',nodes:[
    {id:'walker',position:[0,0,0],primitive:{kind:'sphere',radius:.35}},
    {id:'wall',position:[2.5,1,0],primitive:{kind:'box',width:1,height:2,depth:4}}]},
    simulation:{actors:[{id:'walker',speed}],bodies:[{id:'wall',mode:'fixed',shape:{kind:'box',halfExtents:[.5,1,2]}}]}};
  const run=async visual=>{
    const world=await createWorld(source);t.after(()=>world.dispose());
    const actor=world.actor('walker'), receipts=[], gaps=[];
    for(let tick=0;tick<180;tick++){
      const [dx,,dz]=rootMotionDelta(track,tick,tick+1);
      // Presentation only: computed every tick, never sent to the world.
      visual(tick);
      receipts.push(world.step([actor.intent([dx/(speed*MOTION_STEP),dz/(speed*MOTION_STEP)],world.tick)]));
      gaps.push(sampleRootTrack(track,tick+1).position[0]-world.pose('walker').position[0]);
    }
    return {receipts,gaps,world};
  };
  const plain=await run(()=>{});
  const blended=await run(tick=>blendPoses(pose(.2,-.4),[{pose:pose(Math.sin(tick),-1,1),weight:.5,mask:{arm:1}}]));
  deepEqual(blended.receipts,plain.receipts,'physical receipts do not depend on the visual layer');
  const firstBlocked=plain.receipts.findIndex(row=>row.events[0].blocked);
  ok(firstBlocked>90&&firstBlocked<130,'blocked at tick '+firstBlocked);
  // While free, the body follows the animated root.
  ok(Math.max(...plain.gaps.slice(0,firstBlocked).map(Math.abs))<2e-3,'free-motion error '+Math.max(...plain.gaps.slice(0,firstBlocked).map(Math.abs)));
  // At the wall the collider stops near x = 2 - 0.35 while the clip's root goes on.
  const x=plain.world.pose('walker').position[0];
  ok(x>1.6&&x<1.66,'stopped at '+x);
  ok(Math.abs(plain.gaps.at(-1)-(2.7-x))<1e-9&&plain.gaps.at(-1)>1,'the clip did not write the collider: the host sees the divergence');
});

test('malformed poses, layers and budgets are refused',()=>{
  const base=pose(0,0);
  for(const bad of [null,[],{a:{rotation:[0,0,0,2]}},{a:{rotation:[0,0,0]}},{a:{rotation:[0,0,NaN,1]}},{a:{position:[0,0]}},
    {a:{shear:[1,1,1]}},{a:{scale:[1,1]}},{a:{scale:[1,1,Infinity]}},{a:[0,0,0,1]}])throws(()=>blendPoses(bad),RangeError);
  for(const layers of [[{pose:base,weight:1.5}],[{pose:base,weight:-.1}],[{pose:base,mask:{arm:2}}],[{pose:base,mask:['arm']}],
    [{pose:{ghost:{rotation:[0,0,0,1]}}}],[{pose:base,additive:true}],Array.from({length:17},()=>({pose:base})),'layers'])
    throws(()=>blendPoses(base,layers),RangeError);
  throws(()=>blendPoses(base,[],{previous:{thigh:{rotation:[1,1,1,1]}}}),RangeError);
  throws(()=>blendPoses(base,[],{smooth:true}),RangeError);
  throws(()=>slerpRotation([0,0,0,1],[0,0,0,1],2),RangeError);
  // A bone absent from the base is not created by a masked-out layer either.
  deepEqual(blendPoses(base,[{pose:{ghost:{rotation:[0,0,0,1]}},mask:{}}]),base);
});
