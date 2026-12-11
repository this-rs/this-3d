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

test('coupling refinement improves the independent damped oscillator and constant-pressure work',()=>{
  const k=options.plate.stiffness,c=options.plate.damping,elapsed=.25,ticks=15;
  const alpha=c/(2*m),omega=Math.sqrt(k/m-alpha*alpha),force=rho*g*h0*basin;
  const rectangle=[0,0,nx*dx,nz*dz];
  for(const sign of [-1,1]){
    let prev=Infinity;
    for(const couplingSubsteps of [1,2,4,8]){
      const added=sign*165,yInf=added/k;
      const model=createHydrostaticPlate2D({...options,couplingSubsteps,
        plate:{...options.plate,footprint:rectangle,preload:m*g+force+added}});
      for(let tick=0;tick<ticks;tick++)model.step(tick);
      const s=model.state(),envelope=Math.exp(-alpha*elapsed);
      const y=yInf*(1-envelope*(Math.cos(omega*elapsed)+alpha/omega*Math.sin(omega*elapsed)));
      const v=yInf*envelope*k/(m*omega)*Math.sin(omega*elapsed);
      const error=Math.abs(s.displacement-y)+dt*Math.abs(s.velocity-v);
      ok(error<.60*prev);prev=error;
      near(s.waterWork,force*s.displacement,3e-13);
      near(s.plateFluidWork,-s.waterWork,3e-13);
      near(s.displacedVolume,basin*s.displacement,2e-15);
      near(sum(s.water.depth)*dx*dz,basin*h0,2e-13);
    }
    ok(prev<3e-5,String(prev));
  }
  const stationary=createHydrostaticPlate2D({...options,couplingSubsteps:8});
  for(let i=0;i<20;i++)near(stationary.step(i).stroke,0,1e-15);
});

// Independent continuous-time, small-amplitude limit of the fixed-grid
// PDE and plate equations. Hydrostatic pressure uses a centred surface
// gradient; Rusanov diffusion acts on the surface and on each discharge.
// This reference does not invoke either product integrator or its split.
function linearCoupledReference(f,added,tFinal){
  const n=nx*nz,c=Math.sqrt(g*h0),steps=1200,T=tFinal/steps;
  const force=rho*g*h0*dx*dz*sum(f),k=options.plate.stiffness,damping=options.plate.damping;
  const lattice=(a,i)=>a[2+i]+f[i]*a[0];
  const initial=new Float64Array(3*n+3),work=initial.length-1;
  function rate(a){
    const r=new Float64Array(a.length);
    let loadChange=0;
    for(let i=0;i<n;i++)loadChange+=f[i]*a[2+i];
    loadChange*=rho*g*dx*dz;
    r[0]=a[1];r[1]=(added-k*a[0]-damping*a[1]-loadChange)/m;
    // Integrate only feedback work; the stationary component is force*y.
    r[work]=loadChange*a[1];
    for(let i=0;i<n;i++){
      const x=i%nx,z=Math.floor(i/nx);
      function addAxis(lo,hi,lowWall,highWall,normal,tangent,width){
        const e=lattice(a,i),q=a[normal+i],p=a[tangent+i];
        const eL=lattice(a,lo),eR=lattice(a,hi);
        const qL=(lowWall?-1:1)*a[normal+lo],qR=(highWall?-1:1)*a[normal+hi];
        const pL=a[tangent+lo],pR=a[tangent+hi];
        r[2+i]+=(c*(eR-2*e+eL)-(qR-qL))/(2*width);
        r[normal+i]+=(c*(qR-2*q+qL)-g*h0*(eR-eL))/(2*width);
        r[tangent+i]+=c*(pR-2*p+pL)/(2*width);
      }
      addAxis(x===0?i:i-1,x===nx-1?i:i+1,x===0,x===nx-1,n+2,2*n+2,dx);
      addAxis(z===0?i:i-nx,z===nz-1?i:i+nx,z===0,z===nz-1,2*n+2,n+2,dz);
    }
    return r;
  }
  let a=initial;
  for(let j=0;j<steps;j++){
    const A=rate(a),B=rate(a.map((x,i)=>x+T*A[i]/2)),C=rate(a.map((x,i)=>x+T*B[i]/2));
    const D=rate(a.map((x,i)=>x+T*C[i]));
    a=a.map((x,i)=>x+T*(A[i]+2*B[i]+2*C[i]+D[i])/6);
  }
  return {y:a[0],load:force+rho*g*dx*dz*sum(f.map((w,i)=>w*a[i+2])),work:a[work]};
}

test('split refinement approaches independent small-amplitude pressure and work; exact replay',t=>{
  const horizon=15,elapsed=horizon*dt,f=fractions(options.plate.footprint);
  for(const sign of [-1,1]){
    const added=sign*1,reference=linearCoupledReference(f,added,elapsed);
    let previous=[Infinity,Infinity,Infinity];
    for(const couplingSubsteps of [1,2,4,8]){
      const opts={...options,couplingSubsteps,plate:{...options.plate,preload:options.plate.preload+added}};
      const model=createHydrostaticPlate2D(opts);
      let receipt,resumed;
      for(let i=0;i<horizon;i++){
        receipt=model.step(i);
        if(resumed)deepEqual(resumed.step(i),receipt);
        if(i===7&&couplingSubsteps===8){
          const snapshot=JSON.parse(JSON.stringify(model.checkpoint(),serialize));
          resumed=createHydrostaticPlate2D({...opts,snapshot});
          throws(()=>createHydrostaticPlate2D({...opts,couplingSubsteps:4,snapshot}),/checkpoint/);
        }
      }
      if(resumed)deepEqual(resumed.checkpoint(),model.checkpoint());
      const s=model.state();
      near(sum(s.water.depth)*dx*dz,basin*h0,2e-13);
      const work=s.waterWork-wet*s.displacement;
      const error=[Math.abs(s.displacement-reference.y),Math.abs(receipt.endpointWaterLoad-reference.load),
        Math.abs(work-reference.work)];
      t.diagnostic(JSON.stringify({sign,couplingSubsteps,error,residual:s.waterWork+s.plateFluidWork}));
      ok(error.every((e,i)=>e<.65*previous[i]),JSON.stringify({error,previous}));
      previous=error;
    }
  }
});

test('default remains exact explicit one; a later budget failure never publishes early stages',()=>{
  const moving={...options,plate:{...options.plate,preload:options.plate.preload+165}};
  const a=createHydrostaticPlate2D(moving),b=createHydrostaticPlate2D({...moving,couplingSubsteps:1});
  for(let i=0;i<30;i++)deepEqual(a.step(i),b.step(i));
  deepEqual(a.checkpoint(),b.checkpoint());
  for(const couplingSubsteps of [0,3,16,'2',null]){
    throws(()=>createHydrostaticPlate2D({...options,couplingSubsteps}),/coupling substeps/);
  }
  const spacing=.02,fastDepth=1000,fastArea=nx*nz*spacing**2;
  const fast={...options,dx:spacing,dz:spacing,depth:options.depth.map(()=>fastDepth),couplingSubsteps:8,
    plate:{...options.plate,footprint:[0,0,nx*spacing,nz*spacing],preload:m*g+rho*g*fastDepth*fastArea}};
  // An individual stage is admissible (~53 fluid steps); after four
  // completed stages the fifth exceeds the maximum outer fluid budget.
  const source=createShallowWater2D({nx,nz,dx:spacing,dz:spacing,gravity:g,boundary:'reflecting',depth:fast.depth});
  const perStage=source.advance(dt/8).substeps;
  ok(perStage*4<256&&perStage*5>256);
  const model=createHydrostaticPlate2D(fast),before=model.checkpoint();
  throws(()=>model.step(0),/CFL substep budget/);
  deepEqual(model.checkpoint(),before);
});
