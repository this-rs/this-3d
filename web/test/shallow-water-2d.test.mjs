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
  throws(()=>createShallowWater2D({...options,allowDry:'yes'}),/allowDry/);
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

test('static bed balances a two-axis lake at rest pointwise, including walls and seams',()=>{
  const nx=19,nz=13,dx=.18,dz=.21;
  const bed=rows(nx,nz,(x,z)=>.16*Math.sin(.53*x+.73*z)+.05*Math.cos(.92*x-.45*z));
  const depth=bed.map(b=>.8-b);
  for(const boundary of ['periodic','reflecting']){
    const solver=createShallowWater2D({nx,nz,dx,dz,boundary,depth,bedElevation:bed});
    for(let i=0;i<150;i++)solver.advance(.015);
    const s=solver.state();
    for(let i=0;i<depth.length;i++){
      near(s.depth[i],depth[i],2e-15);
      near(s.dischargeX[i],0,2e-15);
      near(s.dischargeZ[i],0,2e-15);
    }
  }
});

test('moving water over a bed extrudes from the 1D public solver in either axis',()=>{
  const nx=17,nz=11,dx=.17,dz=.23;
  for(const axis of ['x','z'])for(const boundary of ['periodic','reflecting']){
    const useX=axis==='x',n=useX?nx:nz,d=useX?dx:dz;
    const bed=Array.from({length:n},(_,i)=>.15*Math.sin(.92*i));
    const h=bed.map((b,i)=>.9-b+.06*Math.cos(.65*i));
    const q=h.map((v,i)=>.17*v*Math.sin(.81*i));
    const expand=a=>rows(nx,nz,(x,z)=>a[useX?x:z]);
    const one=createShallowWater1D({cellWidth:d,depth:h,discharge:q,boundary,bedElevation:bed});
    const two=createShallowWater2D({nx,nz,dx,dz,boundary,depth:expand(h),bedElevation:expand(bed),
      [useX?'dischargeX':'dischargeZ']:expand(q)});
    for(let i=0;i<70;i++){
      equal(one.advance(.002).substeps,1);
      equal(two.advance(.002).substeps,1);
    }
    const a=one.state(),b=two.state(),normal=b[useX?'dischargeX':'dischargeZ'],tangent=b[useX?'dischargeZ':'dischargeX'];
    for(let i=0;i<nx*nz;i++){
      const index=useX?i%nx:Math.floor(i/nx);
      near(b.depth[i],a.depth[index],3e-15);
      near(normal[i],a.discharge[index],3e-15);
      near(tangent[i],0,1e-15);
    }
  }
});

test('periodic oblique bed reaction has the signed analytic initial momentum rate',t=>{
  for(const [nx,nz] of [[32,16],[64,32],[128,64]])for(const sign of [-1,1]){
    const Lx=8,Lz=6,dx=Lx/nx,dz=Lz/nz,g=9.81;
    const angles=rows(nx,nz,(x,z)=>2*Math.PI*((x+.5)/nx+(z+.5)/nz));
    const S=sinc(Math.PI/nx)*sinc(Math.PI/nz);
    const depth=angles.map(a=>.6+sign*.12*S*Math.sin(a));
    const bedElevation=angles.map(a=>.1*S*Math.cos(a));
    const solver=createShallowWater2D({nx,nz,dx,dz,depth,bedElevation});
    const dt=.001;
    equal(solver.advance(dt).substeps,1);
    const s=solver.state();
    near(sum(s.depth)*dx*dz,28.8,1e-12);
    // On a periodic mesh the homogeneous flux cancels when summed. Only
    // the pressure loss on the lower side of each face contributes.
    const reference=axis=>-g*dx*dz/(axis==='x'?dx:dz)*angles.reduce((acc,_,i)=>{
      const x=i%nx,z=Math.floor(i/nx);
      const j=axis==='x'?z*nx+(x+1)%nx:((z+1)%nz)*nx+x;
      const rise=bedElevation[j]-bedElevation[i],lower=rise>0?i:j;
      return acc+rise*(depth[lower]-Math.abs(rise)/2);
    },0);
    const rates=[sum(s.dischargeX)*dx*dz/dt,sum(s.dischargeZ)*dx*dz/dt];
    near(rates[0],reference('x'),3e-13);
    near(rates[1],reference('z'),3e-13);
    const continuum=[g*.12*.1*(2*Math.PI/Lx)*Lx*Lz/2,g*.12*.1*(2*Math.PI/Lz)*Lx*Lz/2];
    for(let i=0;i<2;i++)near(sign*rates[i]/continuum[i],1,12/nz**2);
    if(nx===128)t.diagnostic(JSON.stringify({sign,rates,continuum}));
  }
});

test('static bed is detached, bounded, and included in same-producer checkpoint identity',()=>{
  const nx=5,nz=7,dx=.3,dz=.2,depth=rows(nx,nz,(x,z)=>.8+.07*Math.cos(x-z));
  const bedElevation=rows(nx,nz,(x,z)=>.07*Math.sin(x+z));
  const options={nx,nz,dx,dz,depth,bedElevation};
  const solver=createShallowWater2D(options),flat=createShallowWater2D({nx,nz,dx,dz,depth});
  const constant=createShallowWater2D({...options,bedElevation:depth.map(()=>1000)});
  for(let i=0;i<8;i++){
    for(const run of [flat,constant,solver])run.advance(.004);
    deepEqual(constant.state(),flat.state());
  }
  const saved=solver.checkpoint();
  const serializer=(_k,v)=>v instanceof Float64Array?Array.from(v):v;
  const resumed=createShallowWater2D({...options,snapshot:JSON.parse(JSON.stringify(saved,serializer))});
  const bed=solver.bedElevation();bed[0]=42;
  near(solver.bedElevation()[0],0,0);
  const changed=bedElevation.slice();changed[4]+=1e-12;
  throws(()=>createShallowWater2D({...options,bedElevation:changed,snapshot:saved}),/checkpoint/);
  throws(()=>createShallowWater2D({...options,snapshot:{...saved,format:'this-3d.shallow-water-2d/2'}}),/checkpoint/);
  throws(()=>createShallowWater2D({...options,bedElevation:depth.map(()=>10001)}),/bounds/);
  throws(()=>createShallowWater2D({...options,bedElevation:[1]}),/bedElevation/);
  throws(()=>solver.advance(60),/CFL substep budget/);
  deepEqual(solver.checkpoint(),saved);
  bedElevation[0]=42;
  for(let i=0;i<20;i++)deepEqual(solver.advance(.02),resumed.advance(.02));
  deepEqual(solver.state(),resumed.state());
});

test('dry-bed Ritter rarefaction converges in both axes without water injection',t=>{
  const g=9.81,h0=.4,c=Math.sqrt(g*h0),time=.4,span=.85,L=8;
  const rear=-c*time,front=2*c*time;
  // Exact cell averages: integrate the quadratic Ritter depth and its
  // cubic discharge in similarity coordinates, not point samples.
  function exact(a,b){
    const l=Math.max(a,rear),r=Math.min(b,front);
    const still=h0*Math.max(0,Math.min(b,rear)-a);
    if(l>=r)return [still/(b-a),0];
    const y=s=>2*c-s/time;
    const h=(y(l)**3-y(r)**3)*time/(27*g);
    const q=(c*(y(l)**3-y(r)**3)-(y(l)**4-y(r)**4)/4)*2*time/(27*g);
    return [(still+h)/(b-a),q/(b-a)];
  }
  for(const axis of ['x','z']){
    let lastH=Infinity,lastQ=Infinity;
    for(const n of [40,80,160,256]){
      const xAxis=axis==='x',d=L/n,m=5,other=span/m;
      const nx=xAxis?n:m,nz=xAxis?m:n,dx=xAxis?d:other,dz=xAxis?other:d;
      const depth=rows(nx,nz,(x,z)=>(xAxis?x:z)<n/2?h0:0);
      const opts={nx,nz,dx,dz,depth,allowDry:true,boundary:'reflecting'};
      const model=createShallowWater2D(opts);
      for(let i=0;i<4;i++)model.advance(time/8);
      const snap=model.checkpoint();
      const resumed=createShallowWater2D({...opts,snapshot:JSON.parse(JSON.stringify(snap,
        (_k,v)=>v instanceof Float64Array?Array.from(v):v))});
      for(let i=0;i<4;i++)deepEqual(model.advance(time/8),resumed.advance(time/8));
      deepEqual(model.checkpoint(),resumed.checkpoint());
      const s=model.state(),q=s[xAxis?'dischargeX':'dischargeZ'],tangent=s[xAxis?'dischargeZ':'dischargeX'];
      let hErr=0,qErr=0,thresholdTip=-Infinity,exactTip=-Infinity;
      for(let j=0;j<n;j++){
        const a=j*d-L/2,b=a+d,[hExact,qExact]=exact(a,b),i=xAxis?j:j*nx;
        hErr+=Math.abs(s.depth[i]-hExact)/n;
        qErr+=Math.abs(q[i]-qExact)/n;
        if(s.depth[i]>.01)thresholdTip=(a+b)/2;
        if(hExact>.01)exactTip=(a+b)/2;
      }
      near(sum(s.depth)*dx*dz,.5*L*span*h0,2e-13);
      ok(s.depth.every((h,i)=>h>=0&&tangent[i]===0&&(h>1e-10||q[i]===0)));
      ok(s.depth.some(h=>h<=1e-10)&&s.depth.some((h,i)=>depth[i]===0&&h>.01));
      ok(hErr<lastH&&qErr<lastQ);
      t.diagnostic(JSON.stringify({axis,n,hErr,qErr,thresholdTip,exactTip}));
      if(n===256){
        ok(hErr<.006&&qErr<.009);
        ok(Math.abs(thresholdTip-exactTip)<.22);
      }
      lastH=hErr;lastQ=qErr;
    }
  }
});

test('a partially dry sloping lake stays at rest pointwise across both axes and boundaries',()=>{
  const nx=17,nz=13,dx=.27,dz=.31;
  const bedElevation=rows(nx,nz,(x,z)=>.074*x+.053*z+.05*Math.sin(.93*x-.74*z));
  const depth=bedElevation.map(b=>Math.max(0,.82-b));
  ok(depth.some(h=>h===0)&&depth.some(h=>h>.5));
  for(const boundary of ['periodic','reflecting']){
    const model=createShallowWater2D({nx,nz,dx,dz,depth,bedElevation,boundary,allowDry:true});
    for(let i=0;i<150;i++)model.advance(.013);
    const s=model.state();
    near(sum(s.depth)*dx*dz,sum(depth)*dx*dz,2e-13);
    for(let i=0;i<depth.length;i++){
      near(s.depth[i],depth[i],2e-15);
      near(s.dischargeX[i],0,2e-15);
      near(s.dischargeZ[i],0,2e-15);
      if(depth[i]===0){
        equal(s.depth[i],0);equal(s.dischargeX[i],0);equal(s.dischargeZ[i],0);
      }
    }
  }
});

test('dry opt-in protects film depth, restore identity, momentum and atomic budgets',()=>{
  const opts={nx:3,nz:3,dx:.1,dz:.1,allowDry:true,depth:Array(9).fill(0)};
  const bad=opts.depth.slice();bad[0]=1e-20;
  for(const axis of ['dischargeX','dischargeZ']){
    throws(()=>createShallowWater2D({...opts,[axis]:bad}),/dry discharge/);
    throws(()=>createShallowWater2D({...opts,depth:Array(9).fill(1e-11),[axis]:bad}),/dry discharge/);
  }
  const empty=createShallowWater2D(opts);
  equal(empty.advance(60).substeps,1);
  deepEqual(Array.from(empty.state().depth),opts.depth);
  const film=createShallowWater2D({...opts,depth:Array(9).fill(1e-11)});
  film.advance(1);
  ok(film.state().depth.every(h=>h===1e-11));
  const shared={...opts,depth:Array(9).fill(.8)};
  const snapshot=createShallowWater2D(shared).checkpoint();
  throws(()=>createShallowWater2D({...shared,allowDry:false,snapshot}),/checkpoint/);
  const partly=createShallowWater2D({...opts,depth:[.8,...opts.depth.slice(1)]});
  const initial=partly.checkpoint();
  throws(()=>partly.advance(60),/CFL substep budget/);
  deepEqual(partly.checkpoint(),initial);
  // The initial speed is legal; finite pressure gradients drive a cell past
  // the admitted speed during the step. The solver must not clip that state.
  const fastDepth=[.1,.2,0,.4,.5,.6,0,.8,.9];
  const fast=createShallowWater2D({...opts,dx:1,dz:1,depth:fastDepth,
    dischargeX:fastDepth.map(h=>h*999.999999)});
  const beforeFast=fast.checkpoint();
  throws(()=>fast.advance(.001),/speed bounds/);
  deepEqual(fast.checkpoint(),beforeFast);

});
