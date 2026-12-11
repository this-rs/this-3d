import test from 'node:test';
import {deepEqual,equal,ok,throws} from 'node:assert/strict';
import {createHydrostaticPlate2D} from '@this-rs/3d/hydrostatic-plate';
import {createShallowWater2D} from '@this-rs/3d/shallow-water-2d';

const nx=13,nz=9,dx=.2,dz=.25,g=10,rho=1000,h0=.65,m=90,dt=1/60;
const [x0,z0,x1,z1]=footprint(),area=(x1-x0)*(z1-z0),basin=nx*nz*dx*dz,wet=rho*g*h0*area;
const sum=v=>v.reduce((a,b)=>a+b,0);
function footprint(){return [.36,.48,1.23,1.19];}
const near=(a,b,tol)=>ok(Math.abs(a-b)<=tol,`${a} vs ${b}, tolerance ${tol}`);
const options={nx,nz,dx,dz,gravity:g,density:rho,depth:Array(nx*nz).fill(h0),
  plate:{footprint:footprint(),mass:m,stiffness:15000,damping:1100,preload:m*g+wet}};
const serialize=(_k,v)=>v instanceof Float64Array?Array.from(v):v;
const shiftedPlate=delta=>({...options,plate:{...options.plate,footprint:[x0+delta,z0+delta,x1+delta,z1+delta]}});
const createFlat=s=>createShallowWater2D({...s,nx,nz,dx,dz,gravity:g,boundary:'reflecting'});
function fractions(bounds){
  const [a,b,c,d]=bounds;
  return Array.from({length:nx*nz},(_,i)=>{
    const x=i%nx*dx,z=Math.floor(i/nx)*dz;
    return Math.max(0,Math.min(x+dx,c)-Math.max(x,a))*Math.max(0,Math.min(z+dz,d)-Math.max(z,b))/(dx*dz);
  });
}

test('analytical area/load survives both grid phases; balanced preload keeps either basin at rest',()=>{
  for(const opts of [options,shiftedPlate(.089)]){
    const model=createHydrostaticPlate2D(opts);
    const ref=createFlat({depth:opts.depth});
    for(let i=0;i<80;i++){
      const r=model.step(i);ref.advance(dt);
      near(r.downwardWaterLoad,wet,6e-12);near(r.endpointWaterLoad,wet,6e-12);
      near(r.stroke,0,1e-14);
    }
    const s=model.state(),flat=ref.state();
    for(let i=0;i<nx*nz;i++){
      near(s.water.depth[i],flat.depth[i],2e-15);
      near(s.water.dischargeX[i],0,2e-14);
      near(s.water.dischargeZ[i],0,2e-14);
    }
    near(s.displacedVolume,0,1e-14);
    near(s.waterWork,0,1e-10);
  }
  // With the plate initially raised, initialize lake at rest against the
  // independently rasterized bed, not a flat water depth.
  const y=.018,f=fractions(options.plate.footprint),depth=f.map(w=>h0-y*w);
  const F=rho*g*dx*dz*sum(f.map((w,i)=>w*depth[i]));
  const raised=createHydrostaticPlate2D({...options,depth,plate:{...options.plate,initialDisplacement:y,
    restDisplacement:y,preload:m*g+F}});
  for(let i=0;i<80;i++){
    const r=raised.step(i);near(r.downwardWaterLoad,F,6e-12);
  }
  near(raised.state().displacement,y,1e-14);
  near(raised.state().displacedVolume,y*area,1e-14);
});

test('signed release displaces volume without creating water and feeds back measured pressure',t=>{
  for(const sign of [-1,1]){
    const added=sign*165;
    const plate={...options.plate,preload:options.plate.preload+added};
    const opts={...options,plate},model=createHydrostaticPlate2D(opts);
    const f=fractions(plate.footprint);
    const first=model.step(0),accepted=added/m*dt*dt;
    near(first.downwardWaterLoad,wet,6e-12);
    near(first.netUpwardForce,added,6e-12);
    near(first.stroke,accepted,3e-17);
    near(first.displacedVolumeChange,area*accepted,3e-17);
    near(first.plateStepFluidWork,-wet*accepted,2e-13);
    const ref=createFlat({depth:opts.depth,bedElevation:f.map(w=>w*accepted*.5)});
    ref.advance(dt);
    const expected=ref.state(),actual=model.state();
    const nextLoad=rho*g*dx*dz*sum(f.map((w,i)=>w*expected.depth[i]));
    near(first.endpointWaterLoad,nextLoad,6e-12);
    near(first.waterStepWork,accepted*(wet+nextLoad)*.5,2e-13);
    for(const k of ['depth','dischargeX','dischargeZ']){
      for(let i=0;i<nx*nz;i++)near(actual.water[k][i],expected[k][i],3e-16);
    }
    let restored;
    let residual=first.exchangeResidual,maxResponse=0,maxX=0,maxZ=0,constantPressureY=0,constantPressureV=0;
    for(let i=1;i<200;i++){
      const r=model.step(i),s=model.state();
      constantPressureV+=dt*(added-plate.stiffness*constantPressureY-plate.damping*constantPressureV)/m;
      constantPressureY+=dt*constantPressureV;
      near(sum(s.water.depth)*dx*dz,basin*h0,2e-13);
      near(sum(s.bedElevation)*dx*dz,s.displacedVolume,2e-15);
      residual+=r.exchangeResidual;
      maxResponse=Math.max(maxResponse,Math.abs(r.endpointWaterLoad-wet));
      maxX=Math.max(maxX,...s.water.dischargeX.map(Math.abs));maxZ=Math.max(maxZ,...s.water.dischargeZ.map(Math.abs));
      if(restored)deepEqual(restored.step(i),r);
      if(i===90){
        const snap=JSON.parse(JSON.stringify(model.checkpoint(),serialize));
        restored=createHydrostaticPlate2D({...opts,snapshot:snap});
      }
    }
    deepEqual(restored.checkpoint(),model.checkpoint());
    const s=model.state();
    near(residual,s.waterWork+s.plateFluidWork,2e-13);
    ok(maxResponse>1&&maxX>.0001&&maxZ>.0001);
    // Compare the coupled endpoint to the analytic discrete oscillator with
    // the initial pressure held fixed; that update has no water response.
    ok(Math.abs(s.displacement-constantPressureY)>.0001);
    // An upward plate reduces its sustained footprint load, and vice versa.
    ok(sign*(s.displacement-constantPressureY)>0);
    t.diagnostic(JSON.stringify({sign,maxResponse,maxX,maxZ,displacement:s.displacement,constantPressureY,residual}));
  }
});

test('unsupported geometry or mechanics and foreign checkpoints fail without changing committed state',()=>{
  throws(()=>createHydrostaticPlate2D({...options,plate:{...options.plate,footprint:[2,0,8,2]}}),/footprint bounds/);
  const saturated=createHydrostaticPlate2D({...options,plate:{...options.plate,preload:1e7}});
  const before=saturated.checkpoint();
  throws(()=>saturated.step(0),/vertical speed/);
  throws(()=>saturated.step(1),/stale/);
  deepEqual(saturated.checkpoint(),before);
  throws(()=>createHydrostaticPlate2D({...options,snapshot:{...before,producer:'outside',
    get water(){throw Error('looked at water after invalid producer');}}}),/checkpoint producer/);
  const normal=createHydrostaticPlate2D(options),snap=normal.checkpoint();
  throws(()=>createHydrostaticPlate2D({...shiftedPlate(.01),snapshot:snap}),/checkpoint/);
  throws(()=>createHydrostaticPlate2D({...options,depth:options.depth.map(()=>0)}),/wet cell/);
  equal(normal.state().tick,0);
  const cflPlate=[.005,.005,.015,.015],cflArea=1e-4;
  const cfl=createHydrostaticPlate2D({...options,dx:.01,dz:.01,depth:options.depth.map(()=>1e4),
    plate:{...options.plate,footprint:cflPlate,preload:m*g+rho*g*cflArea*1e4}});
  const beforeCFL=cfl.checkpoint();
  throws(()=>cfl.step(0),/CFL substep budget/);
  deepEqual(cfl.checkpoint(),beforeCFL);
});
