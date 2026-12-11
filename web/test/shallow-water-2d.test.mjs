import test from 'node:test';
import {deepEqual,equal,ok,throws} from 'node:assert/strict';
import {createShallowWater1D} from '@this-rs/3d/shallow-water';
import {createShallowWater2D} from '@this-rs/3d/shallow-water-2d';

const near=(a,b,tol)=>ok(Math.abs(a-b)<=tol,`${a} vs ${b}, tolerance ${tol}`);
const sum=a=>a.reduce((s,v)=>s+v,0);
const sinc=x=>Math.sin(x)/x;
const rows=(nx,nz,fn)=>Array.from({length:nx*nz},(_,i)=>fn(i%nx,Math.floor(i/nx)));
test('asymmetric X and Z extrusions match the 1D conservative solver under both boundaries',()=>{
  const nx=13,nz=7,dx=.17,dz=.24;
  for(const axis of ['x','z'])for(const boundary of ['periodic','reflecting']){
    const xs=axis==='x',n=xs?nx:nz,d=xs?dx:dz;
    const h=Array.from({length:n},(_,i)=>.6+.1*Math.sin(i*.72));
    const q=h.map((v,i)=>.04*v*Math.cos(i*.83));
    const expand=a=>rows(nx,nz,(x,z)=>a[xs?x:z]);
    const one=createShallowWater1D({cellWidth:d,depth:h,discharge:q,boundary});
    const two=createShallowWater2D({nx,nz,dx,dz,boundary,depth:expand(h),[xs?'dischargeX':'dischargeZ']:expand(q)});
    for(let i=0;i<80;i++){
      equal(one.advance(.002).substeps,1);
      equal(two.advance(.002).substeps,1);
    }
    const a=one.state(),b=two.state(),normal=b[xs?'dischargeX':'dischargeZ'],tangent=b[xs?'dischargeZ':'dischargeX'];
    for(let i=0;i<nx*nz;i++){
      const index=xs?i%nx:Math.floor(i/nx);
      near(b.depth[i],a.depth[index],3e-15);
      near(normal[i],a.discharge[index],3e-15);
      near(tangent[i],0,1e-15);
    }
  }
});

test('reflecting ghosts retain volume and zero normal mass flux at all walls',()=>{
  const nx=7,nz=5,dx=.2,dz=.3,g=9.81,depth=rows(nx,nz,()=>1),qx=depth.map(()=>.14),qz=depth.map(()=>-.08);
  const state=createShallowWater2D({nx,nz,dx,dz,boundary:'reflecting',depth,dischargeX:qx,dischargeZ:qz});
  const dt=.005;state.advance(dt);
  const actual=state.state();
  near(actual.depth[0],1-dt/dx*.14+dt/dz*.08,2e-15);
  near(actual.dischargeX[0],.14-dt/dx*(.14+Math.sqrt(g))*.14+dt/dz*.14*.08,2e-15);
  near(actual.dischargeZ[0],-.08+dt/dz*(.08+Math.sqrt(g))*.08+dt/dx*.14*.08,2e-15);
  for(let i=0;i<30;i++)state.advance(.02);
  near(sum(state.state().depth)*dx*dz,nx*nz*dx*dz,1e-12);
});

test('two-direction reflecting standing wave tracks the independent small-amplitude wave frequency',t=>{
  const lx=8,lz=6,g=9.81,H=.6,amplitude=1e-5,duration=.36;
  const kx=Math.PI/lx,kz=Math.PI/lz, expected=Math.cos(Math.sqrt(g*H)*Math.hypot(kx,kz)*duration);
  const errors=[];
  for(const nx of [24,48,96]){
    const nz=nx*3/4,dx=lx/nx,dz=lz/nz;
    const mode=rows(nx,nz,(x,z)=>Math.cos(kx*(x+.5)*dx)*Math.cos(kz*(z+.5)*dz));
    const model=createShallowWater2D({nx,nz,dx,dz,boundary:'reflecting',depth:mode.map(v=>H+amplitude*v)});
    model.advance(duration);
    const {depth,dischargeX,dischargeZ}=model.state();
    const actual=sum(depth.map((h,i)=>(h-H)*mode[i]))/(amplitude*sum(mode.map(x=>x*x)));
    ok(sum(dischargeX.map(Math.abs))>amplitude&&sum(dischargeZ.map(Math.abs))>amplitude);
    near(sum(depth)*dx*dz,H*lx*lz,1e-10);
    errors.push(Math.abs(actual-expected));
  }
  t.diagnostic('Standing-mode projection errors: '+JSON.stringify(errors));
  ok(errors[2]<.02&&errors[2]<errors[1]&&errors[1]<errors[0],JSON.stringify(errors));
});

test('periodic oblique exact transport retains the predicted phase under two-axis refinement',report=>{
  const lx=8,lz=6,H=.4,t=2,kx=2*Math.PI/lx,kz=2*Math.PI/lz;
  const U=.5,V=.4,eX=-.8,eZ=.6,amp=.08,omega=kx*U+kz*V;
  for(const [nx,nz,minAmplitude,maxPhase] of [[48,24,.39,.001],[96,48,.62,.0004]]){
    const dx=lx/nx,dz=lz/nz,scale=amp*sinc(kx*dx/2)*sinc(kz*dz/2);
    const phase=rows(nx,nz,(x,z)=>kx*(x+.5)*dx+kz*(z+.5)*dz);
    const depth=phase.map(()=>H);
    const dischargeX=phase.map(a=>H*(U+eX*scale*Math.cos(a))),dischargeZ=phase.map(a=>H*(V+eZ*scale*Math.cos(a)));
    const model=createShallowWater2D({nx,nz,dx,dz,depth,dischargeX,dischargeZ});
    model.advance(t);
    const s=model.state(),n=nx*nz;
    const project=(f)=>sum(phase.map((a,i)=>f(a-omega*t)*((s.dischargeX[i]-H*U)*eX+(s.dischargeZ[i]-H*V)*eZ)))*2/(n*H*scale);
    const x=project(Math.cos),y=project(Math.sin);
    ok(Math.hypot(x,y)>minAmplitude&&Math.hypot(x,y)<.7);
    report.diagnostic(JSON.stringify({nx,nz,retainedAmplitude:Math.hypot(x,y),phaseRad:Math.atan2(y,x)}));
    near(Math.atan2(y,x),0,maxPhase);
    near(sum(s.depth)*dx*dz,H*lx*lz,1e-10);
    near(sum(s.dischargeX)*dx*dz,H*U*lx*lz,1e-10);
    near(sum(s.dischargeZ)*dx*dz,H*V*lx*lz,1e-10);
  }
});

test('strict wetness, trusted producer and atomic CFL rejection; exact detached resume',()=>{
  const options={nx:4,nz:3,dx:.1,dz:.15,depth:rows(4,3,(x,z)=>.4+(x+z)*.03)};
  const model=createShallowWater2D(options);
  model.advance(.03);
  const before=model.checkpoint();
  throws(()=>model.advance(60),/CFL substep budget/);
  deepEqual(model.checkpoint(),before);
  throws(()=>createShallowWater2D({...options,depth:[0,...options.depth.slice(1)]}),/wet cell/);
  throws(()=>createShallowWater2D({...options,allowDry:true}),/options/);
  throws(()=>createShallowWater2D({...options,dischargeX:options.depth.map(h=>800*h),
    dischargeZ:options.depth.map(h=>800*h)}),/speed bounds/);
  throws(()=>createShallowWater2D({...options,snapshot:{...before,producer:'wrong',get depth(){throw Error('read foreign depth');}}}),/checkpoint/);
  throws(()=>createShallowWater2D({...options,dx:.2,snapshot:before}),/checkpoint/);
  const resumed=createShallowWater2D({...options,snapshot:structuredClone(before)});
  for(let i=0;i<32;i++)deepEqual(resumed.advance(.03),model.advance(.03));
  deepEqual(resumed.checkpoint(),model.checkpoint());
  resumed.state().depth.fill(0);
  deepEqual(resumed.checkpoint(),model.checkpoint());
});
