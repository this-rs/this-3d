import test from 'node:test';
import {deepEqual, equal, notDeepEqual, ok, throws} from 'node:assert/strict';
import {createPlanetGeology, solvePlanetDrainage} from '@this-rs/3d/planet-geology';

const near=(a,b,tolerance=1e-10)=>ok(Math.abs(a-b)<=tolerance, `${a} vs ${b}`);
const sum=values=>values.reduce((a,b)=>a+b,0);

test('the spherical field has one antimeridian and one value at each pole', () => {
  for (const seed of [0,24,0xffffffff]) {
    const {sample}=createPlanetGeology({seed});
    for (const lat of [-90,-65,0,45,90]) {
      deepEqual(sample(lat,-180),sample(lat,180));
      deepEqual(sample(lat,-172.5),sample(lat,547.5));
      near(sample(lat,-180+1e-9).elevation,sample(lat,180-1e-9).elevation,.0001);
    }
    for (const pole of [-90,90]) {
      deepEqual(sample(pole,0),sample(pole,137));
      near(sample(pole,0).elevation,sample(pole-Math.sign(pole)*1e-9,137).elevation,.0001);
    }
  }
});

test('seeded plates separate trenches, ridges, volcanic mountains and impact basins', () => {
  const {sample}=createPlanetGeology();
  const trench=sample(-15.5,107), ridge=sample(-34,-5), arc=sample(55.5,28);
  ok(trench.elevation< -7000 && trench.convergence>.9 && trench.continentality<.1);
  ok(ridge.elevation> -3000 && ridge.elevation<0 && ridge.divergence>.9 && ridge.continentality<.1);
  ok(arc.elevation>6000 && arc.convergence>.9 && arc.volcanism>.9);
  ok(sample(-42.5,68).impact< -2000 && sample(-45,69.5).impact>500);
  for (let lat=-90;lat<=90;lat+=10) for (let lon=-180;lon<180;lon+=10) {
    const {elevation,impact,...indices}=sample(lat,lon);
    ok(Number.isFinite(elevation) && Number.isFinite(impact));
    for (const index of Object.values(indices)) ok(index>=0 && index<=1);
  }
  deepEqual(createPlanetGeology({seed:24}).sample(55.5,28),arc);
  notDeepEqual(createPlanetGeology({seed:25}).sample(55.5,28),arc);
  deepEqual(createPlanetGeology({seaLevel:80}).sample(55.5,28),{...arc,elevation:arc.elevation-80});
});

test('a local equal-area window samples the same field on either side of the cut and across the pole', () => {
  const world=createPlanetGeology();
  for (const lat of [0,89.999,90,-90]) {
    const grid=world.solve({lat,lon:180,size:7,steps:0});
    deepEqual(grid,world.solve({lat,lon:-180,size:7,steps:0}));
    equal(grid.latitude[24],lat);
    equal(grid.longitude[24],-180);
    if (!lat) {
      ok(grid.latitude[17]>0 && grid.latitude[31]<0);
      ok(grid.longitude[23]>179 && grid.longitude[25]< -179);
    }
    for (let k=0;k<49;k++) {
      const lon=grid.longitude[k];
      ok(lon>=-180 && lon<180);
      equal(grid.initial[k],world.sample(grid.latitude[k],lon).elevation);
    }
    deepEqual(grid.initial,grid.elevation);
  }
  const small=createPlanetGeology({radius:world.radius/2});
  deepEqual(small.solve({size:5,spacing:500}).initial,world.solve({size:5,spacing:1000}).initial);
});

test('D8 uses the diagonal distance and exports a measured single-cell load to sea', () => {
  // Diagonal drop 6, eastward drop 5. The latter is steeper.
  const elevation=[8,8,2, 8,8,3, 8,8,8];
  const options={size:3,spacing:10,steps:1,elevation};
  const grid=solvePlanetDrainage(options);
  equal(grid.receiver[4],5);
  equal(grid.flow[5],2);
  near(grid.erosion[4],.05);
  near(grid.budget.exported,5);
  equal(grid.budget.deposited,0);
  equal(elevation[4],8);
  const shore=solvePlanetDrainage({...options,elevation:[8,8,8, 8,8,-500, 8,8,8]});
  near(shore.budget.exported,8);
  equal(shore.elevation[5],-500);
  equal(shore.flow[5],1);
  equal(shore.waterBudget.rainfall,800);
  equal(shore.waterBudget.exported,800);
});

test('a sealed basin ponds water and deposits its entire load downstream', () => {
  const elevation=Array.from({length:25},(_,k)=>k===12 ? 2 : 10);
  const options={size:5,elevation,spacing:10,steps:1};
  const {flow,receiver,erosion,deposition,budget,waterBudget}=solvePlanetDrainage(options);
  equal(flow[12],9);
  equal(receiver[12],-1);
  equal(waterBudget.retained,900);
  equal(waterBudget.exported,1600);
  equal(budget.exported,0);
  ok(budget.eroded>0);
  near(sum(erosion),deposition[12]);
  near(budget.residual,0);
  for (const inactive of [{rainfall:0},{steps:0},{hardness:Array(25).fill(1)}]) {
    const result=solvePlanetDrainage({...options,...inactive});
    equal(result.budget.eroded,0);
    deepEqual([...result.elevation],elevation);
  }
});

test('repeated erosion conserves sediment, routes the final bed and leaves no state between bakes', () => {
  const world=createPlanetGeology(), options={lat:30,lon:-134,size:65,spacing:1300,steps:12,rainfall:.8};
  const grid=world.solve(options);
  const {size,spacing,rainfall}=options;
  const {initial,elevation,erosion,deposition,receiver,flow,budget,waterBudget}=grid;
  ok(budget.eroded>0 && budget.deposited>0 && budget.exported>0);
  near(budget.eroded,sum(erosion)*spacing**2);
  near(budget.deposited,sum(deposition)*spacing**2);
  near(budget.residual,0,budget.eroded*1e-10);
  near(waterBudget.residual,0,waterBudget.rainfall*1e-10);
  let change=0;
  const incoming=new Float64Array(size*size);
  for (let k=0;k<size*size;k++) {
    ok(grid.moisture[k]>=0 && grid.moisture[k]<=1 && grid.slope[k]>=0);
    ok(erosion[k]>=0 && deposition[k]>=0);
    near(initial[k]-erosion[k]+deposition[k],elevation[k]);
    change+=initial[k]-elevation[k];
    const next=receiver[k];
    if (next!==-1) {
      ok(elevation[next]<elevation[k]);
      incoming[next]+=flow[k];
    }
  }
  for (let k=0;k<size*size;k++) near(flow[k],incoming[k]+(elevation[k]>0 ? rainfall : 0));
  near(change*spacing**2,budget.exported,budget.eroded*1e-10);
  const final=solvePlanetDrainage({size,spacing,elevation,steps:0,rainfall});
  deepEqual(receiver,final.receiver);
  deepEqual(flow,final.flow);
  deepEqual(grid,world.solve(options));
  elevation.fill(0);
  deepEqual(world.solve(options).elevation,final.elevation);
});

test('a full-size unbroken slope drains to the boundary and stays bounded over 32 passes', () => {
  const size=257, spacing=500;
  const elevation=Float64Array.from({length:size*size},(_,k)=>size-k%size);
  const grid=solvePlanetDrainage({size,spacing,steps:32,elevation,rainfall:.1});
  equal(grid.waterBudget.retained,0);
  near(grid.waterBudget.exported,grid.waterBudget.rainfall,.01);
  ok(grid.budget.exported>0);
  near(grid.budget.residual,0,grid.budget.eroded*1e-10);
  near(grid.slope[0],1/spacing);
  for (const h of grid.elevation) ok(h>=1 && h<=size);
});

test('the work bound and finite inputs are checked before solving', () => {
  for (const options of [null,24,{sead:1},{seed:1.2},{seed:-1},{seed:2**32},{radius:0},{seaLevel:NaN}])
    throws(()=>createPlanetGeology(options),RangeError);
  const world=createPlanetGeology();
  for (const args of [[91,0],[-91,0],[0,Infinity],[NaN,0],[0,'42']])
    throws(()=>world.sample(...args),RangeError);
  for (const options of [[],{long:20},{lat:91},{lon:NaN},{size:258},{size:2},{size:4.5},{steps:33},{steps:-1},
      {spacing:0},{rainfall:Infinity},{rainfall:-1},{spacing:1e5,size:257}])
    throws(()=>world.solve(options),RangeError);
  const elevation=Array(9).fill(5);
  for (const invalid of [{elevation:[]},{elevation:Array(9).fill(NaN)},{elevation:new Array(9)},
      {hardness:[.5]},{hardness:Array(9).fill(1.1)}])
    throws(()=>solvePlanetDrainage({size:3,elevation,...invalid}),RangeError);
});
