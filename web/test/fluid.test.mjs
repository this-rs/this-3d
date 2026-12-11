import test from 'node:test';
import assert from 'node:assert/strict';
import {FluidGrid, aerodynamicForce} from '../src/fluid.js';
const near=(a,b,tol)=>assert.ok(Math.abs(a-b)<=tol, `${a} vs ${b} (tol ${tol})`);
const sum=a=>a.reduce((x,y)=>x+y,0);

test('pressure projection removes the analytic gradient of a periodic Fourier mode',()=>{
  const f=new FluidGrid(24,16,.25), h=f.spacing;
  const p=(x,y)=>Math.sin(2*Math.PI*x/f.width)*Math.cos(2*Math.PI*y/f.height);
  for(let y=0;y<f.height;y++) for(let x=0;x<f.width;x++) {
    const k=f.index(x,y);
    f.u[k]=1.25+(p(x,y)-p(x-1,y))/h;
    f.v[k]=-.3+(p(x,y)-p(x,y-1))/h;
  }
  const result=f.project({tolerance:1e-11});
  assert.ok(result.divergenceRms<1e-10, JSON.stringify(result));
  for(const v of f.u) near(v,1.25,1e-10);
  for(const v of f.v) near(v,-.3,1e-10);
});

test('conservative dye advection preserves mass and matches one-cell analytic translation',()=>{
  const f=new FluidGrid(32,16,1);
  f.u.fill(1); f.v.fill(0);
  for(let y=0;y<f.height;y++) for(let x=0;x<f.width;x++) f.dye[f.index(x,y)]=1+.5*Math.sin(2*Math.PI*x/f.width);
  const initial=f.dye.slice(), mass=sum(initial);
  for(let n=0;n<10;n++) {
    const report=f.step(1,{tolerance:1e-10});
    assert.ok(report.divergenceRms<1e-10);
    near(sum(f.dye),mass,1e-9);
  }
  for(let y=0;y<f.height;y++) for(let x=0;x<f.width;x++) near(f.dye[f.index(x,y)],initial[f.index(x-10,y)],1e-12);
  assert.throws(()=>f.advectDye(1.01),RangeError);
});

test('aerodynamic force agrees with q S coefficients and reverses with relative flow',()=>{
  const options={airVelocity:{x:10,y:0},density:1.2,area:2,liftCoefficient:.5,dragCoefficient:.1};
  const f=aerodynamicForce(options);
  near(f.x,12,1e-12); near(f.y,60,1e-12);
  const g=aerodynamicForce({...options,airVelocity:{x:-10,y:0}});
  near(g.x,-12,1e-12); near(g.y,-60,1e-12);
  assert.deepEqual(aerodynamicForce({...options,bodyVelocity:options.airVelocity}),{x:0,y:0});
});

test('nonuniform incompressible flow conserves passive dye under repeated steps',()=>{
  const f=new FluidGrid(20,18,.5);
  // Curl of a periodic vertex stream function: exactly divergence free on MAC faces.
  const psi=(x,y)=>.1*Math.sin(2*Math.PI*x/f.width)*Math.sin(2*Math.PI*y/f.height);
  for(let y=0;y<f.height;y++) for(let x=0;x<f.width;x++){
    const k=f.index(x,y);
    f.u[k]=(psi(x,y+1)-psi(x,y))/f.spacing;
    f.v[k]=-(psi(x+1,y)-psi(x,y))/f.spacing;
    f.dye[k]=1+.25*Math.cos(2*Math.PI*x/f.width)*Math.sin(2*Math.PI*y/f.height);
  }
  const mass=sum(f.dye);
  for(let n=0;n<40;n++){
    const {divergenceRms}=f.step(.25,{tolerance:1e-10});
    assert.ok(divergenceRms<=1.1e-10, `${divergenceRms}`);
    near(sum(f.dye),mass,1e-9);
    assert.ok(f.dye.every(x=>x>=0));
  }
});

test('a rejected step leaves velocity and dye unchanged',()=>{
  const f=new FluidGrid(4,4);
  f.u.fill(2); f.dye[0]=1;
  const u=f.u.slice(),v=f.v.slice(),dye=f.dye.slice();
  assert.throws(()=>f.step(1),RangeError);
  assert.deepEqual(f.u,u); assert.deepEqual(f.v,v); assert.deepEqual(f.dye,dye);
});
