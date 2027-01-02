import {test} from 'node:test';
import {deepEqual,equal,ok} from 'node:assert/strict';
import {sceneStart} from '../examples/descent/scene-start.js';

test('lake links keep swimmer heading separate from the camera and outfit',()=>{
  const swimmer=sceneStart('#nage');
  deepEqual(swimmer,{x:0,z:-47.2,heading:Math.PI,yaw:.75,pitch:.16,
    detail:true,third:true,wetsuit:true,progress:1});
  const bank=sceneStart('#rive');
  deepEqual(sceneStart('#sortie'),{...bank,z:-49.7,detail:.72,wetsuit:true});
  deepEqual(bank,{...swimmer,yaw:Math.PI,pitch:-.11,wetsuit:false,detail:false});
  deepEqual(sceneStart('#lac'),{...swimmer,z:-44,yaw:0,pitch:-.12,heading:undefined,detail:false});
  swimmer.z=0;
  equal(sceneStart('#nage').z,-47.2);
});

test('the beach frames a backlit hiker with a fixed heading independent of the camera',()=>{
  const pose=sceneStart('#plage',{spawn:{x:1.75,z:2.25},groundAt:()=>-2});
  deepEqual(pose,{x:0,z:-34.4,heading:.63,yaw:-.94,pitch:-.025,
    detail:.5,third:true,wetsuit:false,progress:1});
  equal(sceneStart('#mesure-plage'),undefined);
});

test('ground cameras retain their local positions when the renderer supplies a spawn',()=>{
  const view={spawn:{x:1.75,z:2.25}};
  for(const [hash,x,z,yaw,pitch] of [
    ['#feuilles',24.052,-25.533,.03,.673],['#nervures',-11.628,80.948,1.792,.402],
    ['#aiguilles',20.596,-40.108,-.677,.669],['#epicea',24.5,-80.6,2.48,.4],
    ['#ramure',24.5,-80.6,2.11,.315],
    ['#racines',4.16,5.86,0,-.51],
    ['#flore',3.1,-4.9,0,-.68],['#foret',-121,83,0,-.14],['#ile',-264,-136,0,-.3],
    ['#horizon',0,-61,-.81,.104],['#sable',-10.4,-31.8,1.04,-.77],['#oiseaux',0,0,-.425,.615],
    ['#sterne',8.502,-37.835,1.661,-.895],['#tangara',-.374,-59.881,2.014,-.12],
  ]){
    const pose=sceneStart(hash,view);
    deepEqual(pose,sceneStart(hash));
    deepEqual([pose.x,pose.z,pose.yaw,pose.pitch,pose.progress,pose.third,pose.wetsuit],
      [x,z,yaw,pitch,1,false,hash==='#horizon']);
  }
  equal(sceneStart('#oiseaux').time,22.125);
  const {x,z,heading,yaw,pitch,third}=sceneStart('#contact',view);
  deepEqual([heading,yaw,pitch,third],[Math.PI-.48,Math.PI-.48,-.13,true]);
  // The hiker is two metres ahead and half a metre to the side.
  ok(Math.abs((x-1.55)*Math.sin(yaw)+(z+10.4)*Math.cos(yaw)-2)<1e-12);
  ok(Math.abs((x-1.55)*Math.cos(yaw)-(z+10.4)*Math.sin(yaw)+.5)<1e-12);
});

test('the renderer resolves snow and wet arrivals at the actual obstacle-free spawn',()=>{
  const hash='#sol=-49,-20.5',spawn={x:.125,z:-2};
  const preview=sceneStart(hash);
  equal(preview.third,true);
  equal(preview.wetsuit,false);
  for(const height of [-1.01,-1,0,1240]){
    const view={spawn,groundAt(x,z){deepEqual({x,z},spawn);return height;}};
    deepEqual(sceneStart(hash,view),{...preview,...spawn,wetsuit:height< -1});
    deepEqual(sceneStart('#neige',view),{...preview,...spawn,pitch:-.52,heading:0});
    for(const scene of ['#traces','#cumul']){
      deepEqual(sceneStart(scene,view),{...preview,...spawn,pitch:-.93,heading:0,third:false});
    }
  }
});

test('valley close-ups hold the camera at the actual spawn on each slope',()=>{
  const spawn={x:2,z:-3};
  for(const [hash,yaw] of [['#contrejour',1.403],['#pins',1.376]]){
    const pose=sceneStart(hash,{spawn});
    deepEqual([pose.x,pose.z,pose.yaw,pose.pitch,pose.heading,pose.third],[2,-3,yaw,-.07,yaw,true]);
  }
});

test('cloud links distinguish an exact altitude from an animated crossing',()=>{
  for(const [hash,progress,autoplay] of [['#nuages',.274,true],['#nuages=0.0',0,false],
    ['#nuages=0.521',.521,false],['#traversee-nuage',.454,true],['#traversee-nuage=-49,-20.5',.454,true]]){
    const start=sceneStart(hash);
    deepEqual([start.progress,start.cloud,start.autoplay,start.x,start.z,start.third],
      [progress,true,autoplay,0,0,false]);
  }
  for(const hash of [undefined,'','#nuages=1.5','#sol=bad','#vol=1,2,0.3','#monde','#sillage','#traversee'])
    equal(sceneStart(hash),undefined);
});

test('the first-person trail and the deep-water dive have distinct framing',()=>{
  const island=sceneStart('#ilot');
  deepEqual([island.x,island.z,island.yaw,island.pitch,island.third],[-58,-8,1.47,.05,true]);
  const trail=sceneStart('#sentier');
  deepEqual([trail.progress,trail.z,trail.third,trail.wetsuit],[1,0,false,false]);
  const deep=sceneStart('#plongee');
  deepEqual([deep.z,deep.third,deep.wetsuit,deep.detail],[-61,true,true,.36]);
});

test('portrait follows the swimmer at the bank with the entire cap inside the close framing',()=>{
  const pose=sceneStart('#portrait');
  deepEqual(pose,{x:0,z:-34,heading:0,yaw:2.68,pitch:.02,detail:1.75,third:true,wetsuit:true,progress:1});
});

test('the hiker portrait keeps the same pavement as the walk down the shopfronts',()=>{
  const walk=sceneStart('#arcades'),portrait=sceneStart('#visage');
  deepEqual([walk.x,walk.z,walk.third],[-52.5,2.5,false]);
  deepEqual([portrait.x,portrait.z,portrait.third,portrait.wetsuit],[walk.x,walk.z,true,false]);
  ok(portrait.detail>1.5);
  ok(Math.cos(portrait.heading-portrait.yaw)<-.85);
});

test('jogging starts in the dry outfit, facing the camera at the shore',()=>{
  const pose=sceneStart('#jogging');
  deepEqual([pose.x,pose.z,pose.progress,pose.third,pose.wetsuit],[1.55,-32.6,1,true,false]);
  ok(Math.cos(pose.heading-pose.yaw)<-.85);
});
