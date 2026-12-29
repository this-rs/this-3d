import {test} from 'node:test';
import {deepEqual,equal,ok} from 'node:assert/strict';
import {Vector3} from 'three';
import {plantCopse} from '../examples/descent/copse.js';
import {createPlacement} from '../examples/descent/placement.js';
import {worldFrame} from '../examples/descent/world.js';
import {createGroundPlan,standing,stoneFoot,stoneSourceFoot,reserveStone,reserveFittedStone} from '../examples/descent/ground-plan.js';
test('exhaustion and missing projector do not produce a position',()=>{
 const plan=createGroundPlan();
 for(let x=-3;x<=3;x++)for(let z=-3;z<=3;z++)plan.add(x,z,.8);
 equal(plan.settle(0,0,.12),null);equal(plan.settleResult(0,0,.12).state,'unknown');
 const remote=createGroundPlan();remote.also((x,z,least)=>Math.min(least,-.8));
 equal(remote.settle(0,0,.12),null);
 deepEqual(remote.settleResult(0,0,.12),{state:'unknown',reason:'no-projector'});
 equal(remote.settleResult(NaN,0,.12).state,'refused');
 const free=createGroundPlan();free.add(0,0,.5);
 const result=free.settleResult(.3,.4,.2);equal(result.state,'produced');
 ok(free.gap(result.value.x,result.value.z)>=.2-1e-4);
});
test('equal height and x use z, identical candidates are ambiguous',()=>{
 const a={x:0,z:0,h:10},b={x:0,z:.2,h:10};
 deepEqual(standing([a,b]),[b]);deepEqual(standing([b,a]),[b]);
 deepEqual(standing([a,{...a}]),[]);
});


test('measured displaced shell, not its nominal source radius, owns the ground',()=>{
  const points=[new Vector3(-.05,0,-.18),new Vector3(.26,0,.24),new Vector3(.18,.4,-.14)];
  const foot=stoneFoot(points,[0,0,0]);
  ok(foot.x>.1&&foot.radius>.25); // asymmetry and true diagonal
  const ground=createGroundPlan();ground.add(.35,0,.2);
  const before=ground.gap(0,0);
  equal(reserveStone(ground,foot,.3),false); // nominal .12m would have fit the original anchor
  equal(ground.gap(0,0),before); // refusal has no side effect
  const empty=createGroundPlan();ok(reserveStone(empty,foot,.3));
  ok(empty.gap(foot.x,foot.z)<-.25);
  equal(reserveStone(empty,{...foot,x:NaN}),false);
});
test('the actual copse consumer emits no leaf, limb, shade or trunk after exhaustion',()=>{
  const ground=createGroundPlan();
  for(let x=-3;x<=3;x++)for(let z=-3;z<=3;z++)ground.add(x,z,.8);
  const never=()=>{throw Error('refused plant performed a side effect')};
  const finish=plantCopse({mapSite:{},sites:{aspen:[{x:0,z:0,h:2.6,seed:3197,turn:0}]},height:never,
    sun:new Vector3(0,1,0),shade:{project:never,stamp:never},canopy:{cast:never,receiver:never},limb:never,tree:never,plan:ground});
  const shape=finish([]);
  equal(shape.position.length,0);equal(shape.index.length,0);equal(shape.anchor.length,0);
});


test('canonical source shell reservation is rotationally invariant and actual packed containment is mandatory',()=>{
  const shell=[{x:-.05,z:-.18},{x:.26,z:.24},{x:.18,z:-.14}];
  const base=stoneSourceFoot(shell,0),turn=.73,c=Math.cos(turn),s=Math.sin(turn);
  const rotated=shell.map(p=>({x:c*p.x-s*p.z,z:s*p.x+c*p.z}));
  const other=stoneSourceFoot(rotated,turn);
  ok(Math.abs(base.radius-other.radius)<1e-12);
  ok(Math.hypot(other.x-(c*base.x-s*base.z),other.z-(s*base.x+c*base.z))<1e-12);
  const x=10,z=-32,planned={x:x+base.x,z:z+base.z,radius:base.radius};
  const packed=stoneFoot(shell,[x,0,z],x,z);
  const ground=createGroundPlan();
  equal(reserveFittedStone(ground,planned,{...packed,radius:base.radius+.01}),false);
  equal(ground.gap(planned.x,planned.z),1);
  ok(reserveFittedStone(ground,planned,packed));
});
test('receiving chart reprojects the actual stone centre in the original coordinate map',()=>{
  for(const [lat,lon] of [[0,0],[4,122],[-48,-140],[90,0]]){
    const chart=createPlacement(worldFrame(lat,lon));
    for(const [x,z] of [[0,0],[10,-32],[-7,12]]){
      const p=chart.chartOf(x,z);
      ok(Math.hypot(p.x-x,p.z-z)<1e-8);
      const again=chart.project(p.u,p.v,p.sign);
      ok(Math.hypot(again.x-x,again.z-z)<1e-8);
    }
  }
});


test('all viewer turns contain the actual f32 shell envelope, independent angular sweep',()=>{
  const shell=[{x:-.05,z:-.18},{x:.26,z:.24},{x:.18,z:-.14},{x:.09,z:.37}];
  const base=stoneSourceFoot(shell,0),x=10,z=-32;
  for(let k=0;k<720;k++){
    const turn=Math.PI*(k+.3)/360,c=Math.cos(turn),s=Math.sin(turn);
    const shape=shell.map(p=>({x:c*p.x-s*p.z,z:s*p.x+c*p.z}));
    const source=stoneSourceFoot(shape,turn);
    ok(Math.abs(source.radius-base.radius)<1e-12);
    const packed=stoneFoot(shape,[x,0,z],x,z);
    ok(Math.hypot(x+source.x-packed.x,z+source.z-packed.z)+packed.radius<=source.radius);
  }
});
