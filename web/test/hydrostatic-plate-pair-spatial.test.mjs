import test from 'node:test';
import {deepEqual, ok} from 'node:assert/strict';
import {createHydrostaticPlatePair2D} from '@this-rs/3d/hydrostatic-plate';

const lx=2.8, lz=1.8, H=.65, rho=1000, gravity=10;
const dt=1/60, ticks=36, duration=dt*ticks, basinArea=lx*lz;
const A=[.19,.43,.69,1.015];
const footprints={near:[.94,.37,1.34,.885],far:[1.84,.37,2.24,.885]};
const area=r=>(r[2]-r[0])*(r[3]-r[1]);
const baseLoad=r=>rho*gravity*H*area(r);
const sum=x=>x.reduce((a,b)=>a+b,0);
const mechanics=[{mass:90,stiffness:15000,damping:1100}, {mass:100,stiffness:17000,damping:1200}];
const near=(a,b,tol)=>ok(Math.abs(a-b)<=tol,`${a} vs ${b}, tolerance ${tol}`);
const serial=(_k,v)=>v instanceof Float64Array?Array.from(v):v;
function cosineIntegral(lo,hi,n,L){
  if(n===0)return hi-lo;
  const k=n*Math.PI/L;
  return (Math.sin(k*hi)-Math.sin(k*lo))/k;
}

// Derivation independent of the product grid, flux, plate split and raster.
// Orthogonal Neumann cosine modes turn d²(h')/dt² = gH Laplacian(h'+bed)
// into uncoupled spatial oscillators driven by the two plate displacements.
// Exact rectangular modal projection produces the bed and pressure weights.
function continuum(rectangles,actuator,amplitude,modes,steps){
  const n=(modes+1)**2-1;
  const omega2=new Float64Array(n), projections=[new Float64Array(n),new Float64Array(n)];
  const forces=[new Float64Array(n),new Float64Array(n)];
  let mode=0;
  for(let ix=0;ix<=modes;ix++)for(let iz=0;iz<=modes;iz++){
    if(ix===0&&iz===0)continue; // fixed water volume
    const basisArea=basinArea/(ix===0?1:2)/(iz===0?1:2);
    omega2[mode]=gravity*H*((ix*Math.PI/lx)**2+(iz*Math.PI/lz)**2);
    for(let i=0;i<2;i++){
      const [x0,z0,x1,z1]=rectangles[i];
      const overlap=cosineIntegral(x0,x1,ix,lx)*cosineIntegral(z0,z1,iz,lz);
      projections[i][mode]=overlap/basisArea;
      forces[i][mode]=rho*gravity*overlap;
    }
    mode++;
  }
  const total=6+2*n;
  const state=new Float64Array(total), tmp=state.slice(), a=state.slice(), b=state.slice(), c=state.slice(), d=state.slice();
  function loads(s){
    let A=0,B=0;
    for(let i=0;i<n;i++){ A+=forces[0][i]*s[6+i]; B+=forces[1][i]*s[6+i]; }
    return [A,B];
  }
  function rates(s,out){
    let loadA=0,loadB=0;
    for(let i=0;i<n;i++){
      const h=s[6+i];
      loadA+=forces[0][i]*h; loadB+=forces[1][i]*h;
      out[6+i]=s[6+n+i];
      out[6+n+i]=-omega2[i]*(h+projections[0][i]*s[0]+projections[1][i]*s[1]);
    }
    for(let i=0;i<2;i++){
      const {mass,stiffness,damping}=mechanics[i], load=i===0?loadA:loadB;
      out[i]=s[i+2];
      out[i+2]=((i===actuator?amplitude:0)-stiffness*s[i]-damping*s[i+2]-load)/mass;
      out[i+4]=load*s[i+2];
    }
  }
  const h=duration/steps;
  for(let j=0;j<steps;j++){
    rates(state,a); for(let i=0;i<total;i++)tmp[i]=state[i]+h*a[i]/2;
    rates(tmp,b); for(let i=0;i<total;i++)tmp[i]=state[i]+h*b[i]/2;
    rates(tmp,c); for(let i=0;i<total;i++)tmp[i]=state[i]+h*c[i];
    rates(tmp,d); for(let i=0;i<total;i++)state[i]+=h*(a[i]+2*b[i]+2*c[i]+d[i])/6;
  }
  return {stroke:[state[0],state[1]],load:loads(state),feedbackWork:[state[4],state[5]]};
}

function product(rectangles,actuator,amplitude,nx,nz,couplingSubsteps,restart=false){
  const dx=lx/nx,dz=lz/nz;
  const opts={nx,nz,dx,dz,gravity,density:rho,couplingSubsteps,depth:Array(nx*nz).fill(H),
    plates:rectangles.map((footprint,i)=>({...mechanics[i],footprint,
      preload:mechanics[i].mass*gravity+baseLoad(footprint)+(actuator===i?amplitude:0)}))};
  const trial=createHydrostaticPlatePair2D(opts);
  let resumed,last,volumeError=0,workMismatch=0;
  try {
    for(let tick=0;tick<ticks;tick++){
      last=trial.step(tick);
      for(const p of last.plates)
        near(p.exchangeResidual,p.waterStepWork+p.plateStepFluidWork,0);
      if(resumed)deepEqual(resumed.step(tick),last);
      if(restart&&tick===12){
        const snapshot=JSON.parse(JSON.stringify(trial.checkpoint(),serial));
        resumed=createHydrostaticPlatePair2D({...opts,snapshot});
      }
      const s=trial.state();
      volumeError=Math.max(volumeError,Math.abs(sum(s.water.depth)*dx*dz-H*basinArea));
      near(sum(s.bedElevation)*dx*dz,s.displacedVolume,3e-15);
    }
    if(resumed)deepEqual(trial.checkpoint(),resumed.checkpoint());
    const state=trial.state();
    const stroke=state.plates.map(p=>p.displacement);
    const feedbackWork=state.plates.map((p,i)=>p.waterWork-baseLoad(rectangles[i])*p.displacement);
    workMismatch=Math.max(...state.plates.map(p=>Math.abs(p.waterWork+p.plateFluidWork)));
    return {stroke,load:last.plates.map((p,i)=>p.endpointWaterLoad-baseLoad(rectangles[i])),
      feedbackWork,volumeError,workMismatch};
  }finally{trial.dispose();resumed?.dispose();}
}

const pairOf=(sign,actuator)=>sign+'_'+actuator;
// Gates fixed from a disclosed exploratory pass of this exact fixture.
// They do not relax any existing model or prior test admission tolerance.
const errorCaps={near:{stroke:2e-7,load:5e-4,feedbackWork:9e-9},
  far:{stroke:9e-8,load:1.2e-4,feedbackWork:5.5e-10}};
const quantities=['stroke','load','feedbackWork'];

test('spatial two-plate exchange converges at the endpoint without assuming a monotone sequence',t=>{
  const byDistance={};
  for(const [distance,B] of Object.entries(footprints)){
    const rectangles=[A,B], outcomes=byDistance[distance]={};
    for(const actuator of [0,1]){
      const receiver=1-actuator;
      const oracle=continuum(rectangles,actuator,1,58,1152);
      const shorter=continuum(rectangles,actuator,1,42,864);
      for(const sign of [-1,1]){
        const rows=[];
        for(const [nx,nz] of [[14,9],[28,18],[56,36],[112,72]]){
          const p=product(rectangles,actuator,sign,nx,nz,8,nx===28&&sign===1);
          const values=Object.fromEntries(quantities.map(k=>[k,p[k][receiver]]));
          const err={};
          for(const k of quantities){
            const expect=(k==='feedbackWork'?1:sign)*oracle[k][receiver];
            ok(values[k]*expect>0,`${distance} ${actuator} ${sign} ${nx} ${k}: wrong response sign`);
            err[k]=Math.abs(values[k]-expect);
          }
          ok(p.volumeError<4e-13,`water volume: ${p.volumeError}`);
          ok(p.workMismatch<1e-7,`paired quadrature budget: ${p.workMismatch}`);
          rows.push({nx,values,err,volumeError:p.volumeError,workMismatch:p.workMismatch});
        }
        const coarse=rows[0], finest=rows.at(-1);
        for(const k of quantities){
          ok(finest.err[k]<errorCaps[distance][k],`${distance} ${k} absolute error: ${finest.err[k]}`);
          ok(finest.err[k]<.65*coarse.err[k],`${distance} ${k} did not improve: ${finest.err[k]}`);
          const sensitivity=Math.abs(oracle[k][receiver]-shorter[k][receiver]);
          ok(sensitivity<.5*finest.err[k],`${distance} ${k} reference sensitivity: ${sensitivity}`);
        }
        outcomes[pairOf(sign,actuator)]=finest.values;
        t.diagnostic(JSON.stringify({distance,actuator,sign,reference:Object.fromEntries(
          quantities.map(k=>[k,oracle[k][receiver]])),coarse,finest}));
      }
    }
    for(const sign of [-1,1]){
      // Reciprocity of the displacement transfer at fixed configurations;
      // the local force on the differently sized receiver is not reciprocal.
      near(outcomes[pairOf(sign,0)].stroke,outcomes[pairOf(sign,1)].stroke,1e-10);
    }
  }
  for(const key of Object.keys(byDistance.near)){
    const nearResult=byDistance.near[key],far=byDistance.far[key];
    ok(Math.abs(nearResult.stroke)>3*Math.abs(far.stroke));
    ok(Math.abs(nearResult.feedbackWork)>12*Math.abs(far.feedbackWork));
  }
});

test('balanced preload is a stationary negative control for the same receiving ports',()=>{
  for(const B of Object.values(footprints)){
    const p=product([A,B],0,0,56,36,8);
    for(const i of [0,1]){
      near(p.stroke[i],0,3e-15);
      near(p.load[i],0,1e-11);
      near(p.feedbackWork[i],0,1e-13);
    }
  }
});
