import {test} from 'node:test';
import {ok,equal,deepEqual} from 'node:assert/strict';
import {followHail,sampleHail,hailStage} from '../examples/descent/hail-lens.js';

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
