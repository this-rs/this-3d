import assert from 'node:assert/strict';
import test from 'node:test';
import {createLinearSurfaceWaves} from '../examples/linear-surface-waves/model.mjs';

const near=(x,y,tol)=>assert.ok(Math.abs(x-y)<=tol,`${x} vs ${y} (tol ${tol})`);
const g=9.81,rho=1000,L=4,W=1.5,k=2*Math.PI/L,A=.005;

test('linear moving surface returns the finite-depth period and differs from the shallow approximation',t=>{
  for(const H of [.12,2]){
    // Equivalent boundary elimination from bottom Neumann and pressure continuity:
    // omega² = g k [exp(2kH) - 1]/[exp(2kH) + 1].
    const e=Math.exp(2*k*H),omega=Math.sqrt(g*k*(e-1)/(e+1));
    const period=2*Math.PI/omega;
    const wave=createLinearSurfaceWaves({length:L,width:W,depth:H,dt:period/256,
      modes:[{mode:1,eta:[A,0],phi:[0,0]}]});
    for(let i=0;i<256;i++){
      wave.step(i);
      if(i===63)near(wave.sample(0).elevationM,0,1e-14);
      if(i===127)near(wave.sample(0).elevationM,-A,1e-14);
    }
    const shallow=2*Math.PI/(k*Math.sqrt(g*H));
    near(wave.sample(0).elevationM,A,1e-14);
    near(wave.state().timeSeconds,period,2e-15);
    assert.ok(H===2?period>1.7*shallow:Math.abs(period-shallow)<.006*period);
    t.diagnostic(JSON.stringify({depth:H,period,shallow}));
  }
});

test('travelling wave satisfies gravity pressure, kinematics, bottom and interior Laplace balances',()=>{
  const H=.6,dt=1/480,omega=Math.sqrt(g*k*Math.tanh(k*H));
  const config={length:L,depth:H,dt,modes:[{mode:1,eta:[A,0],phi:[0,g*A/omega]}]};
  const wave=createLinearSurfaceWaves(config);
  const sample=(x,y)=>wave.sample(x,y);
  const x=.27,y=-.21;
  for(let i=0;i<107;i++)wave.step(i);
  const angle=k*x-omega*wave.state().timeSeconds;
  const eta=A*Math.cos(angle),vertical=Math.cosh(k*(y+H))/Math.cosh(k*H);
  near(sample(x,y).elevationM,eta,1e-14);
  near(sample(x,y).pressurePerturbationPa,rho*g*eta*vertical,1e-11);
  near(sample(x,0).pressurePerturbationPa-rho*g*sample(x,0).elevationM,0,1e-12);
  near(sample(x,0).elevationRateMPerS,sample(x,0).vMPerS,1e-14);
  near(sample(x,-H).vMPerS,0,1e-14);

  function laplace(h){
    const phi=(a,b)=>sample(a,b).potentialM2PerS;
    return (phi(x+h,y)+phi(x-h,y)+phi(x,y+h)+phi(x,y-h)-4*phi(x,y))/(h*h);
  }
  const coarse=laplace(.02),fine=laplace(.01);
  assert.ok(Math.abs(fine)<.26*Math.abs(coarse));
  assert.ok(Math.abs(fine)<3e-6);
  const a=sample(x,y).potentialM2PerS;
  wave.step(107);
  const p=sample(x,y).pressurePerturbationPa;
  wave.step(108);
  const b=sample(x,y).potentialM2PerS;
  const finePressureError=Math.abs(-rho*(b-a)/(2*dt)-p);
  const coarseWave=createLinearSurfaceWaves({...config,dt:2*dt});
  for(let i=0;i<53;i++)coarseWave.step(i);
  const coarseBefore=coarseWave.sample(x,y).potentialM2PerS;
  coarseWave.step(53);
  near(coarseWave.sample(x,y).pressurePerturbationPa,p,1e-12);
  coarseWave.step(54);
  const coarseError=Math.abs(-rho*(coarseWave.sample(x,y).potentialM2PerS-coarseBefore)/(4*dt)-p);
  assert.ok(finePressureError<.26*coarseError);
  assert.ok(finePressureError<.001);
});

test('independent volume and kinetic-energy quadrature matches modal accounting',t=>{
  const H=.6,wave=createLinearSurfaceWaves({length:L,width:W,depth:H,dt:1/120,
    modes:[{mode:1,eta:[.005,.002],phi:[0,.015]},
      {mode:3,eta:[.0008,-.0003],phi:[.001,.0004]}]});
  const start=wave.state();
  let checked=0;
  for(let i=0;i<240;i++){
    const r=wave.step(i);
    near(r.waveEnergyJ,start.waveEnergyJ,1e-12);
    if(i%71!==0)continue;
    let surface=0,integrated=0;
    for(let ix=0;ix<128;ix++){
      const x=L*(ix+.5)/128,eta=wave.sample(x).elevationM;
      surface+=eta;
      integrated+=.5*rho*g*eta*eta*L*W/128;
      for(let iy=0;iy<192;iy++){
        const s=wave.sample(x,-H+H*(iy+.5)/192);
        integrated+=.5*rho*(s.uMPerS**2+s.vMPerS**2)*H*L*W/(192*128);
      }
    }
    near((H+surface/128)*L*W,r.volumeM3,1e-13);
    near(integrated,r.waveEnergyJ,8e-6);
    checked++;
  }
  assert.equal(checked,4);
  t.diagnostic(JSON.stringify({volume:start.volumeM3,modeEnergyJ:start.waveEnergyJ,checked}));
});

test('late elevation refusal is atomic, replay exact, invalid domains and modes refused',()=>{
  const config={length:L,depth:.7,modes:[{mode:1,eta:[A,0],phi:[0,.008]}]};
  const a=createLinearSurfaceWaves(config),before=a.checkpoint();
  const control=createLinearSurfaceWaves(config,before),r=control.step(0);
  assert.ok(r.candidateElevationBoundM>A/2);
  assert.throws(()=>a.step(0,{maxCandidateElevationM:A/2}),/late elevation/);
  assert.deepEqual(a.checkpoint(),before);
  assert.deepEqual(a.step(0),r);
  for(let t=1;t<47;t++)a.step(t);
  const b=createLinearSurfaceWaves(config,JSON.parse(JSON.stringify(a.checkpoint())));
  for(let t=47;t<99;t++)assert.deepEqual(a.step(t),b.step(t));
  assert.deepEqual(a.state(),b.state());
  assert.deepEqual(a.sample(.51,-.22),b.sample(.51,-.22));
  assert.throws(()=>a.sample(0,.01),/outside/);
  assert.throws(()=>a.step(0),/stale/);
  const empty=createLinearSurfaceWaves({length:L,depth:.7});
  assert.equal(empty.step(0).waveEnergyJ,0);
  assert.equal(empty.sample(0).elevationM,0);
  assert.throws(()=>createLinearSurfaceWaves({...config,depth:1},a.checkpoint()),/checkpoint/);
  assert.throws(()=>createLinearSurfaceWaves({...config,modes:[{mode:0,eta:[0,0],phi:[0,0]}]}),/mode/);
  assert.throws(()=>createLinearSurfaceWaves({...config,modes:[{mode:1,eta:[.3,0],phi:[0,0]}]}),/envelope/);
});
