import {deepEqual, equal, notDeepEqual, throws} from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {Group, PerspectiveCamera, Scene} from 'three';
import {buildSceneV2, validateSceneV2} from '@this-rs/3d/scene-v2';
import {createSceneEffects} from '@this-rs/3d/scene-effects';
import {fillParticles, hash32, normalizeParticles, particleAt, TrailHistory} from '@this-rs/3d/scene-effects-sim';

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
