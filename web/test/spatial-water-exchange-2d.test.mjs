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
