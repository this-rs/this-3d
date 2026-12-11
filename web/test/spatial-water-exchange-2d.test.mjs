import test from 'node:test';
import {deepEqual,equal,ok,rejects} from 'node:assert/strict';
import {createSpatialWaterExchange2D} from '@this-rs/3d/spatial-water-exchange';
import {createShallowWater2D} from '@this-rs/3d/shallow-water-2d';

const nx=5,nz=5,dx=1,dz=1,density=1000,dt=1/60;
const rows=f=>Array.from({length:nx*nz},(_,i)=>f(i%nx,Math.floor(i/nx)));
const near=(a,b,tol)=>ok(Math.abs(a-b)<=tol,`${a} vs ${b}, tolerance ${tol}`);
const sum=a=>a.reduce((s,v)=>s+v,0);
const defaults={nx,nz,dx,dz,density,bodyMass:2,depth:rows(()=>.6),initialBodyPosition:[.30,.60]};
const standalone=(state,opts=defaults)=>createShallowWater2D({
  nx:opts.nx,nz:opts.nz,dx:opts.dx,dz:opts.dz,boundary:'reflecting',...state,
});
function nearWater(now,ref){
  for(const k of ['depth','dischargeX','dischargeZ']){
    for(let i=0;i<now[k].length;i++)near(now[k][i],ref[k][i],2e-15);
  }
}

test('COM-centred bilinear impulse preserves linear and planar moment before transport',async t=>{
  for(const impulse of [[.25,-.10],[-.25,.10]]){
    const model=await createSpatialWaterExchange2D(defaults);
    t.after(()=>model.dispose());
    const before=model.state();
    const [x,z]=before.bodyPosition; // actual Rapier COM, not authored f64
    const receipt=await model.step(0,impulse);
    const after=model.state();
    const cells=[12,13,17,18];
    const expected=[(1-x)*(1-z),x*(1-z),(1-x)*z,x*z];
    deepEqual(receipt.stencil.map(s=>s.cell),cells);
    receipt.stencil.forEach(({weight},i)=>{
      near(weight,[.28,.12,.42,.18][i],4e-8);
      near(weight,expected[i],1e-15);
    });
    near(sum(receipt.stencil.map(s=>s.weight)),1,2e-16);
    deepEqual(receipt.waterImpulse,impulse);
    deepEqual(receipt.bodyImpulse,impulse.map(v=>-v));
    near(after.time,dt,0);
    for(let i=0;i<2;i++){
      near(after.bodyMass*(after.bodyVelocity[i]-before.bodyVelocity[i]),-impulse[i],5e-8);
      near(receipt.measuredBodyImpulse[i],-impulse[i],5e-8);
    }

    // Independently prepare the post-source cell averages, then run a
    // separate public shallow-water solver as the flux reference.
    const fields=before.water;
    let angular=0,px=0,pz=0;
    for(let i=0;i<4;i++){
      const cell=cells[i],jx=impulse[0]*expected[i],jz=impulse[1]*expected[i];
      fields.dischargeX[cell]+=jx/(density*dx*dz);
      fields.dischargeZ[cell]+=jz/(density*dx*dz);
      angular+=(cell%nx-2)*jz-(Math.floor(cell/nx)-2)*jx;
      px+=jx;pz+=jz;
    }
    near(px,impulse[0],1e-16);near(pz,impulse[1],1e-16);
    near(angular+x*receipt.bodyImpulse[1]-z*receipt.bodyImpulse[0],0,1e-16);
    const nearestAngular=z*impulse[0]-x*impulse[1]-impulse[0];
    near(Math.abs(nearestAngular),.07,1e-8); // nearest centre (0,1) is wrong
    const water=standalone(fields);
    water.advance(dt);
    nearWater(after.water,water.state());
    near(sum(after.water.depth),.6*nx*nz,1e-14);
  }
});

test('zero-source baseline and moving mixed-sign checkpoint continuation',async t=>{
  const opts={...defaults,dx:.8,dz:1.2,initialBodyVelocity:[.23,-.19],
    depth:rows((x,z)=>.4+.03*x+.05*z),dischargeX:rows((x,z)=>.04*Math.cos(x-z)),
    dischargeZ:rows((x,z)=>.09*Math.sin(x+z))};
  const base=await createSpatialWaterExchange2D(opts);
  t.after(()=>base.dispose());
  const ref=standalone(base.state().water,opts);
  for(let i=0;i<9;i++){
    const receipt=await base.step(i);
    deepEqual(receipt.measuredBodyImpulse,[0,0]);
    ref.advance(dt);
    nearWater(base.state().water,ref.state());
  }
  const impulse=i=>[i%2?.04:-.08,i%3?.07:-.05];
  for(let i=9;i<17;i++)await base.step(i,impulse(i));
  const cp=base.checkpoint();
  const resumed=await createSpatialWaterExchange2D({...opts,snapshot:structuredClone(cp)});
  t.after(()=>resumed.dispose());
  for(let i=17;i<40;i++)deepEqual(await resumed.step(i,impulse(i)),await base.step(i,impulse(i)));
  deepEqual(resumed.checkpoint(),base.checkpoint());
  cp.water.depth.fill(0);
  ok(base.state().water.depth.every(v=>v>0));
});

test('rejects non-interior, dry, stale, malformed, incompatible and quantized-away exchanges',async t=>{
  await rejects(createSpatialWaterExchange2D({...defaults,initialBodyPosition:[2,0]}),/interior stencil/);
  await rejects(createSpatialWaterExchange2D({...defaults,depth:rows((x,z)=>x===2&&z===3?0:.6)}),/wet cell/);
  const model=await createSpatialWaterExchange2D({...defaults,initialBodyVelocity:[1,.5]});
  t.after(()=>model.dispose());
  const before=model.checkpoint();
  await rejects(model.step(1,[0,0]),/stale/);
  await rejects(model.step(0,[0,NaN]),/water impulse/);
  await rejects(model.step(0,[8000,8000]),/magnitude/);
  await rejects(model.step(0,[500,0]),/body speed/);
  await rejects(model.step(0,[1e-16,0]),/unaccounted body momentum/);
  deepEqual(model.checkpoint(),before);
  await rejects(createSpatialWaterExchange2D({...defaults,initialBodyVelocity:[1,.5],snapshot:{
    ...before,water:{...before.water,producer:'outside'},
  }}),/checkpoint/);
  await rejects(createSpatialWaterExchange2D({...defaults,initialBodyVelocity:[1,.5],snapshot:{
    ...before,water:{...before.water,time:dt},
  }}),/checkpoint clocks/);
  await rejects(createSpatialWaterExchange2D({...defaults,initialBodyVelocity:[1,.5],snapshot:{
    ...before,world:{...before.world,physics:{...before.world.physics,producer:'outside'}},
    get water(){throw Error('looked at water after invalid World producer');},
  }}),/producer/);

  const edge=await createSpatialWaterExchange2D({...defaults,initialBodyPosition:[1.99,0],
    initialBodyVelocity:[5,0]});
  t.after(()=>edge.dispose());
  const atEdge=edge.checkpoint();
  await rejects(edge.step(0,[.1,0]),/interior stencil/); // speculative next World crosses bound
  deepEqual(edge.checkpoint(),atEdge);

  const committed=model.step(0,[.2,.1]);
  await rejects(model.step(0,[.2,.1]),/awaiting prior step/);
  equal((await committed).tick,1);
});

test('automatic drag matches analytic two-axis frozen-mass slip and energy, before flux',async t=>{
  const opts={...defaults,dx:.8,dz:1.2,initialBodyPosition:[.24,.72],initialBodyVelocity:[.75,-.5],
    depth:rows((x,z)=>.4+.03*x+.05*z),dischargeX:rows((x,z)=>.11*Math.cos(x-z)),
    dischargeZ:rows((x,z)=>.09*Math.sin(x+z))};
  for(const beta of [15,1000]){
    const model=await createSpatialWaterExchange2D({...opts,dragCoefficient:beta});
    t.after(()=>model.dispose());
    const before=model.state(),mass=before.bodyMass,area=opts.dx*opts.dz;
    const [x,z]=before.bodyPosition,[u,v]=before.bodyVelocity;
    const cells=[12,13,17,18];
    const fx=x/opts.dx,fz=z/opts.dz;
    const weights=[(1-fx)*(1-fz),fx*(1-fz),(1-fx)*fz,fx*fz];
    const fluids=before.water;
    const hs=cells.map(i=>fluids.depth[i]);
    const cellMasses=hs.map(h=>h*density*area);
    const waterVelocities=cells.map((cell,i)=>[fluids.dischargeX[cell]/hs[i],fluids.dischargeZ[cell]/hs[i]]);
    const slip=[u,v].map((speed,axis)=>speed-sum(waterVelocities.map((value,i)=>value[axis]*weights[i])));
    const inverseMass=1/mass+sum(weights.map((w,i)=>w*w/cellMasses[i]));
    const retained=Math.exp(-beta*dt*inverseMass);
    const expected=slip.map(s=>s*(1-retained)/inverseMass);

    const receipt=await model.step(0);
    const after=model.state();
    deepEqual(receipt.stencil.map(s=>s.cell),cells);
    const beforeMomentum=[u,v].map((speed,axis)=>mass*speed+
      sum(waterVelocities.map((values,i)=>cellMasses[i]*values[axis])));
    const beforeEnergy=.5*(mass*(u*u+v*v)+sum(waterVelocities.map((w,i)=>cellMasses[i]*(w[0]**2+w[1]**2))));
    for(let i=0;i<2;i++){
      near(receipt.waterImpulse[i],expected[i],2e-15);
      near(receipt.measuredBodyImpulse[i],-expected[i],2e-7);
    }
    const newFluidVelocity=waterVelocities.map((w,i)=>w.map((value,axis)=>value+weights[i]*expected[axis]/cellMasses[i]));
    const afterMomentum=after.bodyVelocity.map((speed,axis)=>mass*speed+
      sum(newFluidVelocity.map((values,i)=>cellMasses[i]*values[axis])));
    const afterEnergy=.5*(mass*(after.bodyVelocity[0]**2+after.bodyVelocity[1]**2)+
      sum(newFluidVelocity.map((w,i)=>cellMasses[i]*(w[0]**2+w[1]**2))));
    const signedEnergyDelta=-(1-retained**2)*(slip[0]**2+slip[1]**2)/(2*inverseMass);
    near(afterEnergy-beforeEnergy,signedEnergyDelta,2e-7);
    ok(afterEnergy<beforeEnergy);
    for(let axis=0;axis<2;axis++){
      near(afterMomentum[axis],beforeMomentum[axis],2e-7);
      const measuredSlip=after.bodyVelocity[axis]-sum(newFluidVelocity.map((w,i)=>w[axis]*weights[i]));
      near(measuredSlip,slip[axis]*retained,2e-7);
      ok(measuredSlip*slip[axis]>0&&Math.abs(measuredSlip)<Math.abs(slip[axis]));
    }
    for(let i=0;i<4;i++){
      fluids.dischargeX[cells[i]]+=weights[i]*expected[0]/(density*area);
      fluids.dischargeZ[cells[i]]+=weights[i]*expected[1]/(density*area);
    }
    const flux=standalone(fluids,opts);
    flux.advance(dt);
    nearWater(after.water,flux.state());
    t.diagnostic(JSON.stringify({beta,retained,energyLost:beforeEnergy-afterEnergy,impulse:receipt.waterImpulse}));
  }
});

test('automatic mode limits, exact locally co-moving zero, and configuration-bound replay',async t=>{
  const opts={...defaults,initialBodyVelocity:[.25,-.125],depth:rows((x,z)=>.5+.01*x+.02*z)};
  const equalVelocity={...opts,dischargeX:opts.depth.map(h=>h*.25),dischargeZ:opts.depth.map(h=>h*-.125)};
  const equalFlow=await createSpatialWaterExchange2D({...equalVelocity,dragCoefficient:1000});
  t.after(()=>equalFlow.dispose());
  deepEqual((await equalFlow.step(0)).waterImpulse,[0,0]);

  const zero=await createSpatialWaterExchange2D({...opts,dragCoefficient:0});
  const manual=await createSpatialWaterExchange2D(opts);
  t.after(()=>zero.dispose());t.after(()=>manual.dispose());
  const initial=zero.checkpoint();
  await rejects(zero.step(0,[0,0]),/host impulse/);
  deepEqual(zero.checkpoint(),initial);
  deepEqual(await zero.step(0),await manual.step(0));
  deepEqual(zero.state(),manual.state());

  for(const dragCoefficient of [-1,1001,NaN,null]){
    await rejects(createSpatialWaterExchange2D({...opts,dragCoefficient}),/dragCoefficient/);
  }
  const enabled={...opts,dragCoefficient:3};
  const base=await createSpatialWaterExchange2D(enabled);
  t.after(()=>base.dispose());
  for(let i=0;i<12;i++)await base.step(i);
  const snapshot=base.checkpoint();
  for(const dragCoefficient of [undefined,0,4]){
    await rejects(createSpatialWaterExchange2D({...opts,dragCoefficient,snapshot}),/checkpoint/);
  }
  const resumed=await createSpatialWaterExchange2D({...enabled,snapshot});
  t.after(()=>resumed.dispose());
  for(let i=12;i<35;i++)deepEqual(await base.step(i),await resumed.step(i));
  deepEqual(base.checkpoint(),resumed.checkpoint());
});

test('automatic drag rejects measured energy injection from f32 body rounding atomically',async t=>{
  const model=await createSpatialWaterExchange2D({...defaults,dragCoefficient:1000,initialBodyVelocity:[.25,0],
    dischargeX:defaults.depth.map(h=>(.25-6e-7)*h)});
  t.after(()=>model.dispose());
  const before=model.checkpoint();
  // Frozen algebra predicts a tiny loss, but unequal rounded impulses in
  // the laboratory frame would add about 1.6 nJ without the commit guard.
  await rejects(model.step(0),/non-dissipative rounded drag/);
  deepEqual(model.checkpoint(),before);
});
