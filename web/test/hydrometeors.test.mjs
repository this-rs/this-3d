import {test} from 'node:test';
import {ok,equal,deepEqual} from 'node:assert/strict';
import {advanceSurface,hydrometeor,representative} from '../src/hydrometeors.js';
import {fallout,precipitationAt,rainImpacts} from '../examples/descent/precipitation.js';
import {worldFrame} from '../examples/descent/world.js';

const near=(a,b)=>ok(Math.abs(a-b)<1e-10,`${a} vs ${b}`);

test('volume, deformation, optics and settling depend on phase and diameter',()=>{
  const drop=hydrometeor('rain',.004),flake=hydrometeor('snow',.004);
  near(drop.mass,Math.PI/6*.004**3*1000);
  ok(drop.speed>8&&drop.speed<9&&flake.speed<3);
  ok(flake.mass<drop.mass*.2&&flake.index<drop.index);
  ok(drop.aspect<hydrometeor('rain',.0004).aspect);
  for(const p of [drop,flake]){
    const width=p.diameter/Math.cbrt(p.aspect);
    near(width**3*p.aspect*Math.PI/6*p.density,p.mass);
    ok(p.absorption[0]>p.absorption[2]&&p.absorption[2]>0);
  }
  ok(representative('rain',15).speed>representative('rain',1).speed);
});

test('liquid and solid flux plus vapour cannot exceed the incoming cloud water',()=>{
  const {basis}=worldFrame();
  const sample=(condensate,height)=>precipitationAt({column:(x,y,z,t)=>({
    base:5300,wind:[0,0,0],condensate:t<4000?condensate:0,
  })},basis,0,0,height,5000);
  for(const excess of [0,20,500,1300,1800,3000]){
    const rate=fallout(1230+excess);
    ok(rate<=excess*.0014*3600/300);
    for(const h of [0,1030,1500]){
      const cell=sample(1230+excess,h);
      near(cell.emitted,rate);
      near(cell.emitted,cell.rain+cell.snow+cell.evaporated);
      ok(cell.rain>=0&&cell.snow>=0&&cell.evaporated>=0);
    }
  }
  const virga=sample(1250,0);
  ok(virga.emitted>0&&virga.evaporated===virga.emitted);
  ok(sample(2800,0).temperature>0&&sample(2800,1500).temperature<0);
});

test('lake receives the vertical momentum carried by both phases',()=>{
  for(const [rain,snow] of [[0,8],[6,0],[4,4]]){
    let total=0;
    rainImpacts({impact(x,z,t,strength,j){total+=j;}},()=>-1,0,0,1,0,.5,rain,snow);
    const flux=rain*representative('rain',rain).speed+snow*representative('snow',snow).speed;
    near(total,flux*.5*1.44/3600);
    ok(total>0);
  }
});

const stored=state=>state.liquid+state.ice+state.snow;
test('freeze, snow storage, thaw and drying close the surface mass budget',()=>{
  let state={liquid:1,ice:0,snow:0};
  const step=(fall,seconds)=>{
    const next=advanceSurface(state,fall,seconds);
    near(stored(state)+next.input,stored(next)+next.evaporated+next.infiltrated+next.runoff);
    ok(Object.values(next).every(x=>x>=0));
    state=next;
  };
  step({temperature:-10,snow:6,permeability:0},3600);
  near(state.snow,6);
  ok(state.frozen>.8);
  step({temperature:9,rain:5,permeability:.25},6*3600);
  ok(state.melted>6&&state.runoff>0&&state.infiltrated>0&&state.evaporated>0);
  equal(state.ice+state.snow,0);
  step({temperature:9},3600);
  equal(stored(state),0);
});

test('film responds to slope and soil and stays still when paused',()=>{
  const storm={rain:20,temperature:12,permeability:0};
  const flat=advanceSurface({},storm,600);
  const steep=advanceSurface({},{...storm,slope:1},600);
  const soil=advanceSurface({},{...storm,permeability:1},600);
  ok(steep.runoff>flat.runoff&&steep.liquid<flat.liquid);
  ok(soil.infiltrated>0&&soil.runoff<flat.runoff);
  const paused=advanceSurface(flat,storm,0);
  deepEqual(paused,{liquid:flat.liquid,ice:0,snow:0,input:0,runoff:0,
    infiltrated:0,evaporated:0,melted:0,frozen:0});
});

test('a signed radiation budget determines how much ice can change phase at zero Celsius',()=>{
  const warm=advanceSurface({ice:.4},{netRadiation:334,temperature:0},100);
  near(warm.melted,.1);
  const cold=advanceSurface({liquid:.4},{netRadiation:-33.4,temperature:0},100);
  near(cold.frozen,.01);
});
