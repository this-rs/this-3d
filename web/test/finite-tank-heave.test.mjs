import assert from 'node:assert/strict';
import test from 'node:test';
import {createFiniteTankHeave} from '../examples/finite-tank-heave/model.mjs';

const radius=.3, density=1000, immersion=.2, area=.45, G=9.81;
const near=(x,y,tol)=>assert.ok(Math.abs(x-y)<=tol,`${x} vs ${y} (tol ${tol})`);
// Separate geometric witness: integrate horizontal circular sections in the
// global Y coordinate. The midpoint-rule error for this parabola is O(N^-2).
function submerged(centre,surface){
  const n=5000, bottom=centre-radius, dz=(surface-bottom)/n;
  let volume=0;
  for(let i=0;i<n;i++){
    const z=bottom+(i+.5)*dz-centre;
    volume+=Math.PI*(radius*radius-z*z)*dz;
  }
  return volume;
}
const analyticMass=density*Math.PI*immersion**2*(radius-immersion/3);
const configure=(tankArea=area,initialImmersion=immersion)=>({radius,density,area:tankArea,
  volume:tankArea,mass:analyticMass,initialImmersion});

test('balanced float is stationary; finite-tank level independently closes inventory',()=>{
  const cfg=configure(), model=createFiniteTankHeave(cfg);
  const initial=model.state();
  near(initial.buoyancyN,analyticMass*G,1e-12);
  near(initial.surfaceY-1,analyticMass/density/area,1e-15);
  for(let i=0;i<80;i++) {
    const entry=model.step(i);
    near(entry.stroke,0,1e-15);
    near(entry.waterStepWorkJ,0,1e-12);
  }
  const end=model.state();
  near(end.velocity,0,1e-13);
  near(end.centreY,initial.centreY,1e-14);
  near(cfg.area*end.surfaceY-submerged(end.centreY,end.surfaceY),cfg.volume,1e-10);
});

test('period agrees with independent small-amplitude stiffness at two tank areas',t=>{
  const observed=[];
  for(const a of [area,25]){
    const cfg={...configure(a,immersion-.00025),dt:1/120}, model=createFiniteTankHeave(cfg);
    const restY=createFiniteTankHeave(configure(a)).state().centreY;
    const c=Math.PI*(radius**2-(immersion-radius)**2);
    const expected=2*Math.PI*Math.sqrt(analyticMass*(1-c/a)/(density*G*c));
    let before=model.state(), peakEnergyResidual=0, peakWaterWork=0, peakVolumeError=0;
    const crossings=[];
    for(let i=0;i<520;i++){
      const r=model.step(i),after=model.state();
      near(r.waterStepWorkJ+r.buoyancyWorkJ,0,1e-14);
      peakWaterWork=Math.max(peakWaterWork,Math.abs(r.waterStepWorkJ));
      peakEnergyResidual=Math.max(peakEnergyResidual,Math.abs(r.energyResidualJ));
      peakVolumeError=Math.max(peakVolumeError,Math.abs(cfg.area*after.surfaceY-
        submerged(after.centreY,after.surfaceY)-cfg.volume));
      if(before.centreY>restY&&after.centreY<=restY){
        const frac=(before.centreY-restY)/(before.centreY-after.centreY);
        crossings.push((i+frac)*cfg.dt);
      }
      before=after;
    }
    assert.ok(crossings.length>=3);
    const measured=(crossings.at(-1)-crossings[0])/(crossings.length-1);
    near(measured,expected,.002);
    assert.ok(peakWaterWork>1e-4);
    assert.ok(peakVolumeError<1e-10);
    assert.ok(peakEnergyResidual<2e-12);
    observed.push(measured);
    t.diagnostic(JSON.stringify({area:a,period:measured,expected,peakEnergyResidual,peakVolumeError,peakWaterWork}));
  }
  assert.ok(observed[0]<.8*observed[1]);
});

test('late work refusal, stale ticks and immersion-range rejection preserve state',()=>{
  const cfg=configure(area,immersion-.007), heave=createFiniteTankHeave(cfg);
  const before=heave.checkpoint(), control=createFiniteTankHeave(cfg,before);
  const valid=control.step(0);
  assert.ok(valid.stroke<0 && valid.waterStepWorkJ>1e-4);
  assert.throws(()=>heave.step(0,{maxAbsWaterWorkJ:valid.waterStepWorkJ/2}),/late water work/);
  assert.throws(()=>heave.step(1),/stale/);
  assert.deepEqual(heave.checkpoint(),before);
  assert.deepEqual(heave.step(0),valid);
  const boundary=createFiniteTankHeave({...cfg,initialImmersion:.05*radius,
    initialVelocity:.2});
  const checkpoint=boundary.checkpoint();
  assert.throws(()=>boundary.step(0),/outside band/);
  assert.deepEqual(boundary.checkpoint(),checkpoint);
});

test('trusted same-revision checkpoint exactly repeats the accepted heave and ledger',()=>{
  const cfg=configure(area,immersion+.012), model=createFiniteTankHeave(cfg);
  for(let i=0;i<47;i++)model.step(i);
  const save=JSON.parse(JSON.stringify(model.checkpoint()));
  const restored=createFiniteTankHeave(cfg,save);
  for(let i=47;i<98;i++)assert.deepEqual(restored.step(i),model.step(i));
  assert.deepEqual(restored.state(),model.state());
  assert.deepEqual(restored.checkpoint(),model.checkpoint());
  assert.throws(()=>createFiniteTankHeave({...cfg,area:.5},save),/checkpoint/);
  assert.throws(()=>createFiniteTankHeave(cfg,{...save,waterWorkJ:save.waterWorkJ+1}),/checkpoint/);
});
