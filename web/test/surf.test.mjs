import {test} from 'node:test';
import {equal,deepEqual,ok} from 'node:assert/strict';
import {buildSceneV2} from '@this-rs/3d/scene-v2';
import {coastalSite,openOcean,oceanSpectrum,seaSpecification,seaStateFor} from '../src/ocean.js';
import {createSurf,shoreSpectrum} from '../src/surf.js';
import {createCoastalFlow} from '../src/coastal-flow.js';
import {worldFrame} from '../examples/descent/world.js';
import {createSeaFlow,gameWeatherEpoch,seaWindDirection} from '../examples/descent/sea-flow.js';

const close=(a,b,tol=1e-8)=>ok(Math.abs(a-b)<tol,`${a} vs ${b}`);
const spec={kind:'water',id:'sea',depth:100,size:[320,320],segments:160};
const frame=worldFrame(-50,-45);
const flow=createSeaFlow(frame.basis);

test('the default and each named deep sea agree with a game at the same footprint and site',()=>{
  const game=createSeaFlow(frame.basis,gameWeatherEpoch);
  equal(seaStateFor({effects:[spec]}),'swell');
  for(const name of ['calm','swell','storm']){
    const sea=oceanSpectrum(name,flow);
    const sheet=seaSpecification({...spec,windDirection:seaWindDirection(-50,-45)},name);
    const local=createSurf(name,sheet,game,null);
    for(const [x,z,t] of [[-8,20,0],[2,-1,18],[45,101,41.5]]){
      const a=sea.sample(x,z,t,undefined,local.span),b=local.sample(x,z,t);
      for(const key of ['wave','slopeX','slopeZ','vertical','compression','currentX','currentZ','heave'])
        close(a[key],b[key]);
    }
  }
});

test('exposed beach accepts the incident sea while an enclosed inlet keeps its lake',()=>{
  const beach=worldFrame(-49.9742392603,-46.1946723854);
  ok(coastalSite(beach)&&openOcean(beach));
  equal(coastalSite({height:(x,z)=>Math.hypot(x,z)<550?-5:2}),false);
  equal(coastalSite(frame),false);
});

test('depth-limited rollers conserve the analytic normal, vertical speed and the superimposed wake',()=>{
  const shore=createCoastalFlow({width:64,size:64,height:x=>.25*x-6});
  const sea=oceanSpectrum('storm',flow),surf=shoreSpectrum(sea,shore,flow);
  const h=1e-5;
  for(const x of [-28,-12,6,20,22,23]){
    const t=1.73,z=3,a=surf.sample(x,z,t);
    const y=(x,z,t)=>surf.sample(x,z,t).wave;
    close((y(x+h,z,t)-y(x-h,z,t))/(2*h),a.slopeX,2e-6);
    close((y(x,z+h,t)-y(x,z-h,t))/(2*h),a.slopeZ,2e-6);
    close((y(x,z,t+h)-y(x,z,t-h))/(2*h),a.vertical,2e-6);
    close((surf.sample(x,z,t+h).heave-surf.sample(x,z,t-h).heave)/(2*h),a.heaveSpeed,2e-6);
    const wake={wave:.12,slopeX:.08,slopeZ:.05,currentX:.13};
    equal(surf.sample(x,z,t,wake),wake);
    close(wake.wave,a.wave+.12);
    close(wake.currentX,a.currentX+.13);
    if(x>=20){
      equal(a.breaking,1);
      ok(Math.abs(a.wave)<.39*(6-x*.25));
      ok(a.shear>0);
    }
    if(x< -24){
      equal(a.breaking,0);
      close(a.wave,sea.sample(x,z,t).wave);
    }
  }
});

test('all contacts use the displaced triangle once per instant, including a seek and detach',t=>{
  const surf=createSurf('storm',spec,flow,null);
  const {effects,camera,dispose}=buildSceneV2({version:'2',nodes:[{id:'quay',primitive:{kind:'box'}}],effects:[spec]});
  t.after(dispose);
  const {sample}=surf;
  let calls=0;
  surf.sample=(...args)=>{calls++;return sample(...args);};
  effects.setWaterFlow('sea',flow.sample,true,surf);
  effects.update(2,camera);
  const at=t=>effects.sampleWaterAt('sea',.3,.5,t);
  const point=at(2);
  for(let i=1;i<=19;i++)effects.sampleWaterAt('sea',i*.05,.2,2);
  equal(calls,3);
  close(point.height,.6*sample(0,0,2).wave+.15*sample(2,0,2).wave+.25*sample(0,2,2).wave);
  ok(at(3).height!==point.height);
  deepEqual(at(2),point);
  equal(calls,9);
  let passes=0,rollers=0;
  effects.object.traverse(child=>{
    if(!child.isMesh)return;
    if(child.material.defines.NADIR_ROLLER){rollers++;return;}
    equal(child.material.defines.NADIR_SEA,1);
    equal(child.material.uniforms.seconds.value,2);
    passes++;
  });
  equal(passes,2);
  equal(rollers,1);
  effects.setWaterFlow('sea',null);
  effects.object.traverse(child=>{if(child.isMesh)equal(child.material.defines.NADIR_SEA,undefined);});
  ok(at(2).height!==point.height);
});
