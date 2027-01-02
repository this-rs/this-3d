import {test} from 'node:test';
import {ok,equal,deepEqual} from 'node:assert/strict';
import {followHail,sampleHail,hailStage,bulkAir,airScattering} from '../examples/descent/hail-lens.js';

test('a scrubbed hail lens keeps one scale, physical time and a closed mass balance',()=>{
  const tower={base:4546,top:8648,updraft:30,supercooled:1.136,freezing:1030,altitude:4};
  equal(followHail({...tower,supercooled:0}),undefined);
  const track=followHail(tower);
  const {history,ground,apex,release,scale}=track;
  equal(scale,release.diameter);
  equal(sampleHail(track,1),ground);
  equal(sampleHail(track,0),history[0]);
  equal(hailStage(history[0]),'Neige roulée ↑');
  equal(hailStage(ground),'Fonte partielle');
  const first=sampleHail(track,.456);
  ok(first.time>apex.time&&first.time<release.time&&first.updraft<first.speed);
  equal(hailStage(first),'Croissance sèche ↓');
  for(let i=0;i<=100;i++){
    const s=sampleHail(track,i/100);
    ok(Math.abs(s.time-i/100*ground.time)<1e-10);
    ok(s.diameter<=scale);
    ok(Math.abs(history[0].ice+s.caught-s.ice-s.water-s.shed)<1e-12);
  }
  deepEqual(sampleHail(track,.456),first);
});

test('radial air fractions preserve pore volume through dry growth, wet growth and melting',()=>{
  const tower={base:4546,top:8648,updraft:30,freezing:1030,altitude:4};
  for(const supercooled of [1.136,3,8]){
    const track=followHail({...tower,supercooled});
    for(let i=0;i<=100;i++){
      const body=sampleHail(track,i/100);
      const profile=body.porosity;
      equal(profile.length,12);
      ok(profile.every(p=>p>=0&&p<=1));
      const mean=profile.reduce((a,p,i)=>a+p*((i+1)**3-i**3)/profile.length**3,0);
      ok(Math.abs(mean-bulkAir(body))<1e-6);
      ok(Math.abs(body.density*Math.PI/6*body.diameter**3-body.ice-body.water)<1e-12);
    }
    const {ground}=track;
    deepEqual(ground.porosity,sampleHail(track,.98).porosity);
    ok(ground.porosity[0]>.5);
    const outer=ground.porosity[10];
    const through=Math.exp(-outer*airScattering*ground.diameter);
    if(supercooled===8)ok(through>.99&&outer<.001);
    if(supercooled===1.136)ok(through<.2&&outer>.1);
  }
  const warm=followHail({...tower,supercooled:1.136,freezing:4000});
  equal(warm.ground.ice,0);
  ok(warm.ground.porosity.every(p=>p===0));
});
