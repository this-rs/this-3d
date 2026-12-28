import test from 'node:test';
import {deepEqual,equal,ok,throws} from 'node:assert/strict';
import {createCatchment} from '../src/catchment.js';
import {advanceSurface} from '../src/hydrometeors.js';

const close=(a,b,tol=1e-12)=>ok(Math.abs(a-b)<=tol,`${a} vs ${b}`);
function balance(grid){
  const l=grid.ledger();
  const sum=f=>f.reduce((a,b)=>a+b,0)*grid.dx**2;
  for(const name of ['depth','ice','snow']){
    ok(grid[name].every(x=>Number.isFinite(x)&&x>=0));
    close(sum(grid[name]),name==='depth'?l.liquid:l[name],1e-10);
  }
  close(l.volume,l.liquid+l.ice+l.snow,1e-10);
  close(l.initial+l.input,l.volume+l.infiltrated+l.evaporated+l.lake+l.escaped,1e-10);
  close(l.residual,0,1e-10);
  return l;
}

test('one cell recovers all vertical transfers, including locally released runoff',()=>{
  const grid=createCatchment({nx:1,nz:1,dx:2,bed:3,depth:.005,ice:.0001,snow:.00012,permeability:.4});
  const forcing={rain:24,hail:2,snow:3,temperature:7,netRadiation:140,permeability:.4};
  const expected=advanceSurface({liquid:5,ice:.1,snow:.12},forcing,10);
  grid.advance(10,forcing);
  const l=balance(grid);
  ok(expected.runoff>0);
  close(l.liquid,(expected.liquid+expected.runoff)*.004);
  for(const name of ['input','infiltrated','evaporated','melted','ice','snow'])close(l[name],expected[name]*.004);
  equal(l.escaped+l.lake,0);
});

test('dry slopes create no water, drizzle soaks away and cold rain seals the ground',()=>{
  const grid=createCatchment({nx:4,nz:1,dx:1,bed:[3,2,1,-1],permeability:1,lakeLevel:0});
  for(let i=0;i<6;i++)grid.advance(60,{temperature:45});
  equal(balance(grid).volume,0);
  grid.advance(60,{rain:2,temperature:7});
  const dry=balance(grid);
  equal(dry.volume+dry.lake,0);
  ok(dry.infiltrated>0&&dry.evaporated>0);
  grid.advance(60,{rain:1,temperature:-20});
  const cold=balance(grid);
  ok(cold.frozen>0);
  close(cold.ice,cold.frozen);
  equal(cold.liquid+cold.lake,0);
});

test('flat free surfaces stay still, a sill retains water and overtops only above the crest',()=>{
  const still=createCatchment({nx:3,nz:1,dx:1,bed:[.125,0,.0625],depth:[0,.125,.0625]});
  still.advance(60);
  deepEqual([...still.depth],[0,.125,.0625]);
  deepEqual([...still.velocityX],[0,0,0]);
  const bowl=createCatchment({nx:3,nz:1,dx:.5,bed:[1,1.005,-1],depth:[.004,0,0],lakeLevel:0,permeability:0});
  bowl.advance(60);
  deepEqual([...bowl.depth],[.004,0,0]);
  // Uniform rain fills both land cells. Then only transport remains.
  bowl.advance(60,{rain:600});
  const full=bowl.depth[0],prior=balance(bowl).lake;
  ok(full>.005);
  for(let i=0;i<60;i++)bowl.advance(1);
  const after=balance(bowl);
  ok(bowl.depth[0]<full&&bowl.depth[0]>=.005);
  ok(after.lake>prior);
  equal(after.escaped,0);
});

test('a pulse travels one face per step, with no row wrap and the right velocity sign',()=>{
  const grid=createCatchment({nx:3,nz:2,dx:1,bed:[1,2,3,0,4,4],depth:[0,0,.01,0,0,0]});
  grid.advance(.5);
  ok(grid.depth[1]>0&&grid.velocityX[2]<0);
  equal(grid.velocityZ[2],0);
  equal(grid.depth[0]+grid.depth[3],0);
  grid.advance(.5);
  ok(grid.depth[0]>0);
  equal(grid.depth[3],0);
  grid.advance(.5);
  ok(grid.depth[3]>0&&grid.velocityZ[0]>0);
  balance(grid);
});

test('a finite receiving lake rises by the routed volume over its area and limits further inflow',()=>{
  const base={nx:3,nz:1,dx:.5,bed:[.01,-2,.01],depth:[.1,0,.1],lakeLevel:0};
  const pond=createCatchment({...base,lakeArea:.01}),sea=createCatchment(base);
  for(let i=0;i<50;i++){
    pond.advance(1);
    sea.advance(1);
    const l=balance(pond);
    close(l.lakeLevel,l.lake/.01);
    ok(l.lakeLevel<=.01+pond.depth[0]+1e-12);
    close(pond.depth[0],pond.depth[2]);
    equal(pond.depth[1],0);
  }
  ok(balance(pond).lakeLevel>.1);
  equal(balance(sea).lakeLevel,0);
  ok(sea.ledger().lake>pond.ledger().lake);
});

test('a thaw releases accumulated snow and hail into the receiving lake without new precipitation',()=>{
  const grid=createCatchment({nx:4,nz:1,dx:.25,bed:[.5,.3,.1,-1],permeability:0,lakeLevel:0});
  grid.advance(60,{snow:90,hail:30,temperature:-4});
  const cold=balance(grid);
  equal(cold.liquid+cold.lake,0);
  close(cold.snow,3*cold.ice);
  for(let i=0;i<20;i++)grid.advance(60,{temperature:18,netRadiation:500});
  const warm=balance(grid);
  close(warm.input,cold.input);
  close(warm.melted,cold.input);
  equal(warm.snow+warm.ice,0);
  ok(warm.lake>.6*cold.input);
});

test('even on steep rough beds and long steps gravity alone cannot increase potential energy',()=>{
  const bed=Float64Array.from({length:225},(_,i)=>Math.sin(i*3.1)*12+Math.cos(i*.5)*3);
  const depth=bed.map((_,i)=>i%3===0?2:i%3===1?.00001:0);
  const grid=createCatchment({nx:15,nz:15,dx:.025,bed,depth});
  const energy=()=>grid.depth.reduce((e,h,i)=>e+h*(bed[i]+h*.5),0);
  let before=energy();
  for(let i=0;i<60;i++){
    grid.advance(i%2?60:.01);
    const after=energy();
    ok(after<=before+1e-11);
    ok(grid.velocityX.every(Number.isFinite)&&grid.velocityZ.every(Number.isFinite));
    balance(grid);
    before=after;
  }
});

test('diagonal velocity stays below the free-fall speed even across a steep step',()=>{
  const grid=createCatchment({nx:2,nz:2,dx:.01,bed:[0,0,0,0],depth:[1,.9,.9,.9]});
  grid.advance(.00001);
  const x=grid.velocityX[0],z=grid.velocityZ[0];
  ok(x>0&&z>0);
  close(x,z);
  ok((x*x+z*z)/2<=9.81*.1);
  balance(grid);
});

test('extreme rain and a drainable rim preserve all outlets separately',()=>{
  const bed=Array.from({length:81},(_,i)=>i===4?0:1+Math.min(i%9,8-i%9,Math.floor(i/9),8-Math.floor(i/9)));
  const grid=createCatchment({nx:9,nz:9,dx:.25,bed,lakeLevel:0,openEdges:true});
  for(let k=0;k<8;k++)grid.advance(60,{rain:10000,temperature:60});
  const l=balance(grid);
  close(l.input,49*.25**2*8*60*10000/3.6e6);
  ok(l.lake>0&&l.escaped>0);
});

test('invalid grids, nonfinite forcing or an unbounded interval fail before changing the state',()=>{
  const base={nx:2,nz:1,dx:1,bed:[1,0]};
  for(const options of [{bed:[0]},{bed:[1,NaN]},{nx:513},{dx:0},{depth:-1},{permeability:2},
    {lakeLevel:0,depth:.01},{lakeArea:0},{openEdges:true}])
    throws(()=>createCatchment({...base,...options}),RangeError);
  const grid=createCatchment(base);
  const before=grid.ledger();
  for(const [dt,fall] of [[61],[0],[-1],[1,{rain:NaN}],[1,{snow:-1}],[1,{hail:Infinity}],[1,{temperature:Infinity}]])
    throws(()=>grid.advance(dt,fall),RangeError);
  deepEqual(balance(grid),before);
});
