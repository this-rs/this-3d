import {deepEqual,equal,ok,rejects,throws} from 'node:assert/strict';
import test from 'node:test';
import {Raycaster, Vector3} from 'three';
import {createWorld} from '@this-rs/3d/world';
import {buildSceneV2} from '@this-rs/3d/scene-v2';

const scene={version:'2',nodes:[
  {id:'block',position:[0,1.5,4],primitive:{kind:'box',width:1,height:1,depth:1}},
  {id:'second',position:[9,1.5,4],primitive:{kind:'box',width:1,height:1,depth:1}},
  {id:'probe',position:[0,1.5,2],primitive:{kind:'sphere',radius:.1}},
]};
const source={format:'this.world/1',scene,simulation:{gravity:[0,0,0],bodies:[
  {id:'block',mode:'fixed',shape:{kind:'box',halfExtents:[.5,.5,.5]},resizeBox:true},
  {id:'second',mode:'fixed',shape:{kind:'box',halfExtents:[.5,.5,.5]},resizeBox:true},
  {id:'probe',mode:'dynamic',shape:{kind:'sphere',radius:.1}},
]}};
const ray={origin:[0,1.5,0],direction:[0,0,1],maxDistance:10,mode:'fixed'};
const overlap={center:[0,1.5,3],radius:.05,mode:'fixed'};
const sweep={...overlap,center:[0,1.5,0],direction:[0,0,1],maxDistance:10};
const resize=(atTick,halfExtents=[.5,.5,1.25],body='block')=>({body,atTick,halfExtents});
function visualHit(view){
  const caster=new Raycaster(new Vector3(...ray.origin),new Vector3(...ray.direction),0,ray.maxDistance);
  view.scene.updateMatrixWorld(true);
  return caster.intersectObject(view.objects.get('block'))[0]?.distance;
}

test('one committed cuboid moves actual Rapier and Three surfaces at the same tick',async t=>{
  const w=await createWorld(source);t.after(()=>w.dispose());
  const view=buildSceneV2(scene);t.after(()=>view.dispose());
  const old=view.syncCommittedBox(w,'block');
  const fake={tick:0,matchesPresentationScene:()=>true,boxGeometry:()=>old};
  throws(()=>view.syncCommittedBox(fake,'block'),/actual World/);
  const authentic=w.boxGeometry;
  w.boxGeometry=()=>({...old,halfExtents:[3,3,3]});
  deepEqual(view.syncCommittedBox(w,'block'),old);
  w.boxGeometry=authentic;
  equal(visualHit(view),3.5);equal(w.raycast(ray).distance,3.5);
  equal(w.overlapSphere(overlap).hits.length,0);
  ok(Math.abs(w.sweepSphere(sweep).distance-3.45)<1e-4);
  // Negative control: editing only the renderable does not affect the native query.
  view.objects.get('block').scale.z=2.5;
  equal(visualHit(view),2.75);equal(w.raycast(ray).distance,3.5);
  view.syncCommittedBox(w,'block');equal(visualHit(view),3.5);
  const step=w.step([],{boxResizes:[resize(0)]});
  deepEqual(step.boxResizes,[resize(0)]);equal(step.tick,1);
  throws(()=>view.syncCommittedBox(w,'block',old.tick),/stale/);
  equal(visualHit(view),3.5);
  const sample=view.syncCommittedBox(w,'block',step.tick);
  equal(sample.tick,w.raycast(ray).tick);
  equal(visualHit(view),2.75);equal(w.raycast(ray).distance,2.75);
  equal(w.overlapSphere(overlap).hits[0].id,'block');
  ok(Math.abs(w.sweepSphere(sweep).distance-2.7)<1e-4);
  // Host pressure against the committed box: actual Rapier reply stops a moving probe.
  const noResize=await createWorld(source);t.after(()=>noResize.dispose());
  noResize.step();
  for(let i=0;i<60;i++)for(const current of [w,noResize])
    current.step([],{wrenches:[{body:'probe',atTick:current.tick,force:[0,0,3]}]});
  ok(w.pose('probe').position[2]<2.66,'the probe stops at the widened face');
  ok(noResize.pose('probe').position[2]>3.3,'same load reaches the original further face');
  sample.halfExtents[2]=99;equal(w.boxGeometry('block').halfExtents[2],1.25);
});

test('rejects the whole batch, preserves a paused frame, replays and restores dimensions',async t=>{
  const w=await createWorld(source);t.after(()=>w.dispose());
  const view=buildSceneV2(scene);t.after(()=>view.dispose());
  const initial=w.checkpoint();
  const old=view.syncCommittedBox(w,'block');
  // Reading/rendering without a committing tick cannot mutate physics.
  deepEqual(view.syncCommittedBox(w,'block'),old);deepEqual(w.checkpoint(),initial);
  for(const options of [
    {boxResizes:[resize(0),resize(1,[.5,.5,1],'second')]},
    {boxResizes:[resize(0),resize(0)]},
    {boxResizes:[resize(0),resize(0,[.5,.5,4],'second')]},
    {boxResizes:[resize(0),resize(0,[.5,.5,1],'probe')]},
    {boxResizes:[resize(0)],wrenches:[{body:'probe',atTick:1,force:[1,0,0]}]},
    {boxResizes:null},
  ])throws(()=>w.step([],options),/resize|stale|exceeds/);
  deepEqual(w.checkpoint(),initial);deepEqual(w.journal(),[]);equal(visualHit(view),3.5);
  const first=w.step([],{boxResizes:[resize(0),resize(0,[.5,.5,.01],'second')]});
  equal(w.tick,1);equal(w.boxGeometry('second').halfExtents[2],Math.fround(.01));
  const checkpoint=w.checkpoint();
  const restored=await createWorld(source,{snapshot:checkpoint});t.after(()=>restored.dispose());
  const resumed=view.syncCommittedBox(restored,'block');
  equal(resumed.tick,1);equal(visualHit(view),restored.raycast(ray).distance);
  const row=resize(1,[.5,.5,.75]);
  deepEqual(w.step([],{boxResizes:[row]}),restored.step([],{boxResizes:[row]}));
  equal(restored.raycast(ray).distance,3.25);
  const replay=await createWorld(source);t.after(()=>replay.dispose());
  deepEqual(replay.step([],{boxResizes:first.boxResizes}),first);
  deepEqual(replay.step([],{boxResizes:[row]}),w.journal()[1]);
  deepEqual(replay.checkpoint(),w.checkpoint());
  const wrong=buildSceneV2({...scene,title:'other-snapshot'});t.after(()=>wrong.dispose());
  throws(()=>wrong.syncCommittedBox(w,'block'),/wrong authored scene/);
});

test('compound, jointed, sensor and nonfixed shapes are not resizable',async()=>{
  for(const mutate of [
    x=>{x.simulation.bodies[0].mode='dynamic'},
    x=>{x.simulation.bodies[0].sensor=true},
    x=>{x.simulation.bodies[0].shape={kind:'compound',parts:[{shape:{kind:'box',halfExtents:[.5,.5,.5]}},{shape:{kind:'box',halfExtents:[.5,.5,.5]}}]}},
    x=>{x.simulation.joints=[{a:'block',b:'probe',anchorA:[0,0,0],anchorB:[0,0,0]}]},
    x=>{x.scene.nodes[0].primitive.width=2},
    x=>{x.scene.nodes[0].scale=2},
    x=>{x.simulation.bodies.pop();x.simulation.actors=[{id:'probe'}]},
  ]){
    const fixture=structuredClone(source);mutate(fixture);
    await rejects(createWorld(fixture),/Resizable box|Invalid joint/i);
  }
});
