import {test} from 'node:test';
import {ok,equal,deepEqual} from 'node:assert/strict';
import {hailJourney} from '../src/hail.js';

const storm={base:5000,top:9500,freezing:1030,updraft:29,supercooled:1};
const near=(x,y)=>ok(Math.abs(x-y)<1e-12,`${x} vs ${y}`);

test('a lofted graupel embryo crosses the core and falls through cloud base',()=>{
  const journey=hailJourney(storm,true);
  const {formed,release,ground,history}=journey;
  const first=history[0];
  ok(formed&&first.diameter<.005&&first.density<500);
  ok(first.updraft>first.speed&&release.diameter>.005&&release.density>first.density);
  ok(release.dry>0&&release.wet===0);
  equal(release.altitude,storm.base);
  equal(ground.altitude,0);
  ok(ground.ice>0&&ground.ice<release.ice);
  let descending=false;
  for(let i=1;i<history.length;i++){
    const a=history[i-1],b=history[i];
    ok(b.time>a.time&&b.drift>a.drift&&b.altitude<storm.top);
    near(b.altitude,a.altitude+(a.updraft-a.speed)*(b.time-a.time));
    if(b.altitude<a.altitude)descending=true;
    if(descending)ok(b.altitude<=a.altitude);
    if(b.altitude<storm.base)equal(b.caught,release.caught);
  }
  deepEqual(hailJourney(storm),{...journey,history:[]});
});

test('dry rime, wet accretion, film drainage and melting conserve water',()=>{
  for(const column of [storm,{...storm,base:1000,supercooled:6},{...storm,freezing:4000}]){
    const {history,ground,formed}=hailJourney(column,true);
    ok(formed);
    if(column.supercooled>1)ok(ground.wet>0&&ground.shed>0);
    if(column.freezing===4000){
      equal(ground.phase,'rain');
      equal(ground.ice,0);
      ok(ground.water>0);
    }
    for(const s of history){
      ok(s.ice>=0&&s.water>=0&&s.roughness>=0&&s.roughness<=1);
      if(s.ice>0)ok(s.water<=.1*Math.PI*s.diameter**2);
      near(history[0].ice+s.caught,s.ice+s.water+s.shed);
      near(history[0].ice+s.dry+s.wet,s.ice+s.melted);
      near(s.density*Math.PI/6*s.diameter**3,s.ice+s.water);
    }
  }
});

test('a shallow, weak, liquid-starved or single-phase tower cannot produce hail',()=>{
  for(const change of [{top:7000},{updraft:7},{supercooled:0},{supercooled:.01},
    {freezing:9600},{freezing:-1000},{altitude:6000}])
    equal(hailJourney({...storm,...change}).formed,false);
});

test('settling continues to sweep up droplets after the apex, until cloud exit',()=>{
  const {history,release,ground}=hailJourney(storm,true);
  const apex=history.reduce((a,b)=>a.altitude>b.altitude?a:b);
  ok(apex.altitude>storm.base&&apex.caught>0);
  const descent=history.find(s=>s.time>apex.time&&s.altitude<(apex.altitude+storm.base)/2);
  ok(descent.altitude>storm.base&&descent.speed>descent.updraft);
  ok(apex.caught<descent.caught&&descent.caught<release.caught);
  ok(apex.ice<descent.ice&&descent.ice<release.ice);
  equal(ground.caught,release.caught);
  near(release.ice+release.water,ground.ice+ground.water+ground.shed-release.shed);
});

test('out-of-domain columns cannot leave an unbounded or partial trajectory',()=>{
  for(const change of [{updraft:Number.MAX_VALUE},{supercooled:Infinity},{seed:NaN},
    {base:5000,top:5000+1e-10},{altitude:-1e30},{top:1e30}])
    deepEqual(hailJourney({...storm,...change},true),
      {formed:false,release:null,ground:null,history:[]});
});
