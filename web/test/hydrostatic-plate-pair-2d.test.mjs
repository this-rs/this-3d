import test from 'node:test';
import {deepEqual,equal,ok,throws} from 'node:assert/strict';
import {createHydrostaticPlatePair2D} from '@this-rs/3d/hydrostatic-plate';
import {createShallowWater2D} from '@this-rs/3d/shallow-water-2d';

const nx=11,nz=7,dx=.2,dz=.24,n=nx*nz,g=10,rho=1000,H=.63,dt=1/60,W=nx*dx,Z=nz*dz;
const sum=v=>v.reduce((a,b)=>a+b,0);
const near=(a,b,tol)=>ok(Math.abs(a-b)<=tol,`${a} vs ${b}, tolerance ${tol}`);
const rectArea=([a,b,c,d])=>(c-a)*(d-b);
const overlap=([a,b,c,d],i)=>{
  const x=i%nx*dx,z=Math.floor(i/nx)*dz;
  return Math.max(0,Math.min(x+dx,c)-Math.max(x,a))*Math.max(0,Math.min(z+dz,d)-Math.max(z,b));
};
const X=[.25,.30,.8,.98],Y=[.82,.30,1.39,.98];
const load0=p=>rho*g*H*rectArea(p);
const makePlate=(footprint,mass)=>({footprint,mass,stiffness:15000,damping:1200,preload:mass*g+load0(footprint)});
const base={nx,nz,dx,dz,gravity:g,density:rho,depth:Array(n).fill(H),plates:[makePlate(X,90),makePlate(Y,100)]};
const serial=(_k,v)=>v instanceof Float64Array?Array.from(v):v;
const load=(rect,h)=>rho*g*sum(Array.from(h,(depth,i)=>overlap(rect,i)*depth));

test('closed basin static cross-load follows analytic volume and raster Jacobian',()=>{
  const unresolvedA=[.65,.37,.70,.45],unresolvedB=[.701,.37,.77,.45];
  // The last physical pair is separated by 1 mm and shares one coarse
  // cell; the reference raster cross term then reverses the sharp sign.
  for(const [A,B,shared] of [[X,Y,false],[X,[.802,.36,1.02,.92],false],[unresolvedA,unresolvedB,true]]){
    for(const sign of [-1,1]){
      const stroke=sign*.025,areas=[rectArea(A),rectArea(B)];
      const a=Array.from({length:n},(_,i)=>overlap(A,i)/(dx*dz));
      const b=Array.from({length:n},(_,i)=>overlap(B,i)/(dx*dz));
      const surfaceRise=areas[0]*stroke/(W*Z);
      const depth=a.map(w=>H+surfaceRise-w*stroke);
      const deltaB=rho*g*stroke*(areas[0]*areas[1]/(W*Z)-dx*dz*sum(a.map((w,i)=>w*b[i])));
      const loads=[load(A,depth),load(B,depth)];
      near(loads[1]-load0(B),deltaB,5e-12);
      if(shared){ok(sum(a.map((w,i)=>w*b[i]))>0);ok(sign*deltaB<0);}
      else ok(sign*deltaB>0);
      const plates=[{...makePlate(A,90),initialDisplacement:stroke,restDisplacement:stroke,preload:900+loads[0]},
        {...makePlate(B,100),preload:1000+loads[1]}];
      const opts={...base,depth,plates,couplingSubsteps:4};
      if(shared){
        throws(()=>createHydrostaticPlatePair2D(opts),/shared raster cell/);
        continue;
      }
      const model=createHydrostaticPlatePair2D(opts);
      for(let tick=0;tick<30;tick++){
        const r=model.step(tick);
        near(r.plates[0].downwardWaterLoad,loads[0],8e-12);
        near(r.plates[1].downwardWaterLoad,loads[1],8e-12);
        near(r.plates[0].stroke,0,2e-15);near(r.plates[1].stroke,0,2e-15);
      }
      const s=model.state();
      near(sum(s.water.depth)*dx*dz,H*W*Z,5e-14);
      near(sum(s.bedElevation)*dx*dz,areas[0]*stroke,5e-15);
      for(const field of [s.water.dischargeX,s.water.dischargeZ])ok(field.every(q=>Math.abs(q)<1e-14));
    }
  }
});

test('one actuator moves the other only through the common basin; exact replay and order symmetry',t=>{
  for(const sign of [-1,1]){
    const added=sign*200,plates=base.plates.map((p,i)=>({...p,preload:p.preload+(i===0?added:0)}));
    const opts={...base,plates},model=createHydrostaticPlatePair2D(opts);
    const reverse=createHydrostaticPlatePair2D({...opts,plates:[plates[1],plates[0]]});
    const first=model.step(0),reversed=reverse.step(0);
    deepEqual(first.plates,reversed.plates.toReversed());
    const analyticalStroke=added/plates[0].mass*dt*dt;
    near(first.plates[0].stroke,analyticalStroke,3e-17);
    near(first.plates[1].stroke,0,2e-17);
    const staged=createShallowWater2D({nx,nz,dx,dz,gravity:g,boundary:'reflecting',depth:base.depth,
      bedElevation:Array.from({length:n},(_,i)=>analyticalStroke*.5*overlap(X,i)/(dx*dz))});
    staged.advance(dt);
    const expected=staged.state(),receiverLoad=load(Y,expected.depth);
    near(first.plates[1].endpointWaterLoad,receiverLoad,5e-12);
    const actuatorEndpoint=load(X,expected.depth);
    near(first.plates[0].waterStepWork,analyticalStroke*(load0(X)+actuatorEndpoint)/2,2e-13);
    near(first.plates[0].plateStepFluidWork,-analyticalStroke*load0(X),2e-13);
    near(first.plates[1].waterStepWork,0,2e-14);
    for(const key of ['depth','dischargeX','dischargeZ']){
      const actual=model.state().water[key];
      for(let i=0;i<n;i++)near(actual[i],expected[key][i],3e-16);
    }
    const second=model.step(1),receiverStroke=dt*dt*(load0(Y)-receiverLoad)/plates[1].mass;
    near(second.plates[1].stroke,receiverStroke,4e-17);
    ok(Math.abs(receiverStroke)>1e-9);
    deepEqual(second.plates,reverse.step(1).plates.toReversed());
    let resumed,peakReceiver=0,peakVolume=0;
    for(let i=2;i<125;i++){
      const r=model.step(i);
      if(i<10)deepEqual(r.plates,reverse.step(i).plates.toReversed());
      if(resumed)deepEqual(resumed.step(i),r);
      if(i===28)resumed=createHydrostaticPlatePair2D({...opts,snapshot:JSON.parse(JSON.stringify(model.checkpoint(),serial))});
      const s=model.state();
      peakReceiver=Math.max(peakReceiver,Math.abs(s.plates[1].displacement));
      peakVolume=Math.max(peakVolume,Math.abs(sum(s.water.depth)*dx*dz-W*Z*H));
      near(sum(s.bedElevation)*dx*dz,s.displacedVolume,3e-15);
      for(let j=0;j<2;j++)near(r.plates[j].exchangeResidual,r.plates[j].waterStepWork+r.plates[j].plateStepFluidWork,0);
    }
    deepEqual(resumed.checkpoint(),model.checkpoint());
    const control=createHydrostaticPlatePair2D(base);
    for(let i=0;i<125;i++)control.step(i);
    near(control.state().plates[1].displacement,0,2e-15);
    ok(peakReceiver>.0005&&peakVolume<1e-13);
    t.diagnostic(JSON.stringify({sign,receiverFirstLoadDelta:receiverLoad-load0(Y),receiverStroke,peakReceiver,peakVolume}));
  }
});

test('overlapping plates, invalid checkpoints and a failing second plate reject atomically',()=>{
  throws(()=>createHydrostaticPlatePair2D({...base,plates:[base.plates[0],makePlate([.5,.4,.92,1.2],100)]}),/overlapping/);
  const model=createHydrostaticPlatePair2D({...base,plates:[base.plates[0],{...base.plates[1],preload:1e7}]});
  const checkpoint=model.checkpoint();
  throws(()=>model.step(0),/vertical speed/);
  throws(()=>model.step(-1),/stale/);
  deepEqual(model.checkpoint(),checkpoint);
  const normal=createHydrostaticPlatePair2D(base),cp=normal.checkpoint();
  throws(()=>createHydrostaticPlatePair2D({...base,plates:base.plates.toReversed(),snapshot:cp}),/checkpoint/);
  throws(()=>createHydrostaticPlatePair2D({...base,snapshot:{...cp,producer:'outside',
    get water(){throw new Error('read foreign water');}}}),/checkpoint/);
  equal(normal.state().tick,0);
});
