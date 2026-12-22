import {deepEqual, equal, notDeepEqual, ok, throws} from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {Group, PerspectiveCamera, Scene} from 'three';
import {buildSceneV2, validateSceneV2} from '@this-rs/3d/scene-v2';
import {createSceneEffects} from '@this-rs/3d/scene-effects';
import {allocateParticleQuota, fillParticles, hash32, normalizeParticles, particleAt, TrailHistory} from '@this-rs/3d/scene-effects-sim';
import {createWorld} from '@this-rs/3d/world';
import {lab} from '../support/world-fixture.mjs';

const cases=JSON.parse(readFileSync(new URL('../../crates/optics/tests/fixtures/effects-cases.json',import.meta.url),'utf8'));
const doc=effects=>({version:'2',nodes:structuredClone(cases.nodes),effects});

test('validates the shared valid effect documents',()=>{
  for(const effects of cases.valid)validateSceneV2(doc(effects));
});
test('rejects the shared invalid effect documents',()=>{
  for(const c of cases.invalid){
    const effects=c.generate?Array.from({length:c.generate},(_,i)=>({id:'v'+i,kind:'volume'})):c.effects;
    throws(()=>validateSceneV2(doc(effects)),TypeError,c.why);
  }
});
test('a decal without size is refused at validation, before any build',()=>{
  const bare=doc([{id:'d',kind:'decals',position:[0,.01,0]}]);
  throws(()=>validateSceneV2(bare),/effects\[0\]\.size: required/);
  throws(()=>buildSceneV2(bare),/effects\[0\]\.size: required/);
  const built=buildSceneV2(doc([{id:'d',kind:'decals',size:[2,1]}]));
  equal(built.effects.objects.size,1);built.dispose();
});
test('limits of the scene are admitted and refused as by the Rust twin',()=>{
  for(const {why,valid,effects,effectLimits} of cases.limits){
    const scene={...doc(effects),effectLimits};
    if(valid)validateSceneV2(scene);else throws(()=>validateSceneV2(scene),TypeError,why);
  }
});
test('effects stay optional',()=>{validateSceneV2({version:'2',nodes:cases.nodes});});

const spec={id:'p',kind:'particles',rate:50,lifetime:2,seed:9,emitter:'cone',angle:30,speed:[1,4],gravity:[0,-9.8,0]};
const snapshot=(s,t)=>{const n=s.count,pos=new Float32Array(3*n),col=new Float32Array(4*n),size=new Float32Array(n);
  const live=fillParticles(s,t,pos,col,size);return {live,pos:[...pos.slice(0,3*live)],col:[...col.slice(0,4*live)],size:[...size.slice(0,live)]};};
test('particles are deterministic: same seed and time give the same state, in any call order',()=>{
  const a=normalizeParticles(spec),b=normalizeParticles(spec);
  const first=snapshot(a,3.3);snapshot(a,0.5);snapshot(a,9);
  deepEqual(snapshot(a,3.3),first);deepEqual(snapshot(b,3.3),first);
  notDeepEqual(snapshot(normalizeParticles({...spec,seed:10}),3.3).pos,first.pos);
});
test('particles respect lifetime, count and the 20000 bound',()=>{
  const s=normalizeParticles(spec);equal(s.count,100);
  equal(snapshot(s,0).live,1);       // one particle at t=0
  equal(snapshot(s,50).live,100);    // steady state: rate*lifetime
  const o={};equal(particleAt(s,0,0,o),true);equal(o.age,0);equal(particleAt(s,5,0,o),false);
  equal(normalizeParticles({...spec,rate:10000,lifetime:2}).count,20000);
});
test('emitter shapes stay in their volume',()=>{
  const o={};
  const box=normalizeParticles({...spec,emitter:'box',extent:[1,2,3],speed:[0,0],gravity:[0,0,0]});
  for(let j=0;j<box.count;j++)if(particleAt(box,j,5,o)){
    if(Math.abs(o.x)>1+1e-9||Math.abs(o.y)>2+1e-9||Math.abs(o.z)>3+1e-9)throw new Error('box');
  }
  const ball=normalizeParticles({...spec,emitter:'sphere',radius:2,speed:[0,0],gravity:[0,0,0]});
  for(let j=0;j<ball.count;j++)if(particleAt(ball,j,5,o)&&Math.hypot(o.x,o.y,o.z)>2+1e-9)throw new Error('sphere');
});
test('hash32 is stable',()=>{equal(hash32(1,2,3),hash32(1,2,3));notDeepEqual(hash32(1,2,3),hash32(1,2,4));});
test('trail history is bounded and forgets old samples',()=>{
  const h=new TrailHistory(4,1);for(let i=0;i<20;i++)h.push(i*.1,i,0,0);
  equal(h.points.length<=4,true);equal(h.points.at(-1).x,19);
  h.push(0,0,0,0);equal(h.points.length,1); // time went backwards: reset
});

test('builds and disposes every effect kind headlessly',()=>{
  const all=cases.valid.flat().map(e=>({...e,enabled:undefined}));
  const built=buildSceneV2(doc(all.map(({enabled,...e})=>e)));
  equal(built.effects.objects.size,all.length);
  const camera=new PerspectiveCamera(50,1,.1,100);camera.position.set(0,2,6);camera.updateMatrixWorld(true);camera.updateProjectionMatrix();
  built.scene.updateMatrixWorld(true);
  built.effects.update(1,camera);built.effects.update(1.5,camera);
  const p=built.effects.objects.get('sparks');
  equal(p.geometry.drawRange.count>0,true);
  const before=[...p.geometry.attributes.position.array.slice(0,12)];
  built.effects.update(1.5,camera);
  deepEqual([...p.geometry.attributes.position.array.slice(0,12)],before);
  built.dispose();equal(built.effects.objects.size,0);
});
test('disabled effects are hidden and not simulated',()=>{
  const b=buildSceneV2(doc([{id:'s',kind:'particles',rate:10,lifetime:1,enabled:false}]));
  const camera=new PerspectiveCamera();b.effects.update(1,camera);
  equal(b.effects.objects.get('s').visible,false);equal(b.effects.objects.get('s').geometry.drawRange.count,0);
  b.dispose();
});

const emitter=(id,rate,seed,priority)=>({id,sim:normalizeParticles({...spec,id,rate,seed}),...(priority===undefined?{}:{priority})});
const quotaEmitters=()=>[emitter('smoke',50,1,1),emitter('sparks',150,2,5),emitter('dust',25,3),emitter('ash',25,4)];
test('one particle budget shared by priority: never more alive than the quota at any time, and a time alone gives the state after a restore',()=>{
  const emitters=quotaEmitters(), plan=allocateParticleQuota(emitters,{maxParticles:380});
  // Asked: 100, 300, 50, 50. Sparks first, smoke takes what is left, the rest is off.
  deepEqual(plan.map(({id,requested,granted})=>[id,requested,granted]),[['smoke',100,80],['sparks',300,300],['dust',50,0],['ash',50,0]]);
  ok(plan[1].sim===emitters[1].sim,'an emitter granted in full is untouched');
  let unbounded=0, peak=0;
  for(let t=0;t<12;t+=.137){
    const live=plan.map(row=>snapshot(row.sim,t).live);
    live.forEach((count,index)=>ok(count<=plan[index].granted,`${plan[index].id} at ${t}: ${count} alive`));
    const total=live.reduce((a,b)=>a+b,0);
    ok(total<=380);peak=Math.max(peak,total);
    // Once every slot has been born, a reduced emitter is full: its share is used, not wasted.
    if(t>=2.1)ok(live[0]>=79&&live[1]>=299,`steady state at ${t}: ${live}`);
    unbounded=Math.max(unbounded,emitters.reduce((sum,row)=>sum+snapshot(row.sim,t).live,0));
  }
  ok(peak>=378&&unbounded>=498,`quota ${peak}, without it ${unbounded}`);
  // A reduced emitter emits more slowly; its particles still live their whole life.
  const state={};
  let oldest=0;
  for(let slot=0;slot<plan[0].sim.count;slot++)if(particleAt(plan[0].sim,slot,9,state))oldest=Math.max(oldest,state.life);
  ok(oldest>.97,`oldest smoke particle is at ${oldest} of its life`);
  // Restore: the plan is plain data and a time alone gives the state, whatever was asked before.
  const restored=JSON.parse(JSON.stringify(plan));
  const first=snapshot(plan[0].sim,7.3);
  snapshot(plan[0].sim,.2);snapshot(plan[0].sim,11);
  deepEqual(snapshot(plan[0].sim,7.3),first);
  deepEqual(snapshot(restored[0].sim,7.3),first);
  ok(first.live>=79);
  // Enough budget changes nothing; none turns everything off; the order of the list does not matter.
  deepEqual(allocateParticleQuota(emitters,{maxParticles:500}).map(row=>row.sim===emitters.find(e=>e.id===row.id).sim),[true,true,true,true]);
  deepEqual(allocateParticleQuota(emitters,{maxParticles:0}).map(row=>snapshot(row.sim,5).live),[0,0,0,0]);
  deepEqual(allocateParticleQuota([...emitters].reverse(),{maxParticles:380}).map(({id,granted})=>[id,granted]),[['ash',0],['dust',0],['sparks',300],['smoke',80]]);
  // Equal priority: by identifier.
  deepEqual(allocateParticleQuota([emitter('b',25,1),emitter('a',25,2)],{maxParticles:60}).map(row=>row.granted),[10,50]);
  throws(()=>allocateParticleQuota(emitters,{maxParticles:-1}),RangeError);
  throws(()=>allocateParticleQuota([emitters[0],emitters[0]],{maxParticles:10}),TypeError);
  throws(()=>allocateParticleQuota([{id:'x',sim:{}}],{maxParticles:10}),TypeError);
});
test('effects on, under quota, or off: the world receipts are the same',async t=>{
  const worlds=await Promise.all([createWorld(lab),createWorld(lab),createWorld(lab)]);
  t.after(()=>{for(const world of worlds)world.dispose();});
  const [off,full,capped]=worlds, emitters=quotaEmitters();
  const plans=[undefined,allocateParticleQuota(emitters,{maxParticles:500}),allocateParticleQuota(emitters,{maxParticles:120})];
  const peaks=[0,0,0];
  for(let tick=0;tick<120;tick++){
    const move=tick<60?[1,0]:[0,1];
    const receipts=worlds.map(world=>world.step([world.actor('alpha').intent(move,world.tick)]));
    deepEqual(receipts[1],receipts[0]);deepEqual(receipts[2],receipts[0]);
    // The emitters follow the actor on the presentation clock; nothing is written back.
    plans.forEach((plan,index)=>{
      if(!plan)return;
      const at=worlds[index].pose('alpha').position;
      peaks[index]=Math.max(peaks[index],plan.reduce((sum,row)=>sum+snapshot(row.sim,worlds[index].tick/60).live,0));
      ok(at.every(Number.isFinite));
    });
  }
  ok(peaks[1]>peaks[2]&&peaks[2]<=120&&peaks[2]>100,`alive: ${peaks}`);
  deepEqual(full.journal(),off.journal());deepEqual(capped.journal(),off.journal());
  deepEqual(full.checkpoint(),off.checkpoint());deepEqual(capped.checkpoint(),off.checkpoint());
});
test('a scene that declares a limit is built within it: what is drawn is counted at every time, by who asked first',t=>{
  const emitters=[{id:'smoke',kind:'particles',rate:50,lifetime:2,priority:1},{id:'sparks',kind:'particles',rate:150,lifetime:2,priority:5},
    {id:'dust',kind:'particles',rate:25,lifetime:2},{id:'ash',kind:'particles',rate:25,lifetime:2,enabled:false},{id:'mark',kind:'decals',size:[1,1]}];
  const build=effectLimits=>{const built=buildSceneV2({...doc(emitters),...(effectLimits?{effectLimits}:{})});t.after(()=>built.dispose());return built.effects;};
  const camera=new PerspectiveCamera(), drawn=(effects,time)=>{effects.update(time,camera);return Object.fromEntries(['smoke','sparks','dust','ash'].map(id=>[id,effects.objects.get(id).geometry.drawRange.count]));};
  const free=build(), limited=build({maxParticles:380}), none=build({maxParticles:0});
  equal(free.quota,undefined);
  // Asked: 100, 300, 50, and an emitter that is off asks for nothing.
  deepEqual(limited.quota,[{id:'smoke',requested:100,granted:80},{id:'sparks',requested:300,granted:300},{id:'dust',requested:50,granted:0}]);
  const total=counts=>Object.values(counts).reduce((a,b)=>a+b,0);
  let peak=0, unbounded=0;
  for(let time=0;time<9;time+=.137){
    const counts=drawn(limited,time);
    ok(total(counts)<=380&&counts.smoke<=80&&counts.dust===0&&counts.ash===0,`${time}: ${JSON.stringify(counts)}`);
    peak=Math.max(peak,total(counts));unbounded=Math.max(unbounded,total(drawn(free,time)));
    equal(total(drawn(none,time)),0);
  }
  ok(peak>=378&&unbounded>=448,`${peak} drawn within the limit, ${unbounded} without one`);
  // The buffers are those of the share, not of what was asked.
  equal(limited.objects.get('smoke').geometry.attributes.position.count,80);
  equal(limited.objects.size,5,'an emitter left with nothing is still there, and empty');
  // One who is given all it asks for is the same as without a limit.
  const positions=effects=>{effects.update(3.3,camera);return [...effects.objects.get('sparks').geometry.attributes.position.array];};
  deepEqual(positions(limited),positions(free));
});
