import test from 'node:test';
import {deepEqual,ok} from 'node:assert/strict';
import {createHydrostaticPlate2D} from '@this-rs/3d/hydrostatic-plate';

const lx=2.4,lz=2,H=.65,g=10,rho=1000,M=90,k=15000,c=1100,ticks=24,dt=1/60,T=ticks*dt;
const width=.73,length=.61,plateArea=width*length,basinArea=lx*lz,F0=rho*g*H*plateArea;
const near=(a,b,tol)=>ok(Math.abs(a-b)<=tol,`${a} vs ${b}, tolerance ${tol}`);
const sum=a=>a.reduce((s,v)=>s+v,0);
// Exact inner product with an unnormalised reflected cosine mode.
function integral(lo,hi,n,L){
  if(n===0)return hi-lo;
  const w=n*Math.PI/L;
  return (Math.sin(w*hi)-Math.sin(w*lo))/w;
}

// Independent continuum small-amplitude reference, not a discretisation
// of the product flux. Expand h' in Neumann cosine eigenmodes; by eliminating
// q each coefficient satisfies h''_nm=-ω²(h_nm + f_nm*y). The zero mode
// stays zero because the plate displaces water without adding mass.
function modalOracle(footprint,applied,modes,steps){
  const [x0,z0,x1,z1]=footprint;
  const n=(modes+1)**2-1;
  const forcing=new Float64Array(n),force=new Float64Array(n),omega2=new Float64Array(n);
  let loc=0;
  for(let i=0;i<=modes;i++)for(let j=0;j<=modes;j++){
    if(i===0&&j===0)continue;
    const overlap=integral(x0,x1,i,lx)*integral(z0,z1,j,lz),mass=basinArea/(i===0?1:2)/(j===0?1:2);
    forcing[loc]=overlap/mass;
    omega2[loc]=g*H*((i*Math.PI/lx)**2+(j*Math.PI/lz)**2);
    force[loc++]=rho*g*overlap;
  }
  const work=2*n+2,values=new Float64Array(work+1);
  const a=values.slice(),b=values.slice(),d=values.slice(),e=values.slice(),tmp=values.slice(),h=T/steps;
  function rate(v,out){
    let delta=0;
    for(let i=0;i<n;i++){
      const index=i+2,depth=v[index];
      delta+=force[i]*depth;
      out[index]=v[index+n];
      out[index+n]=-omega2[i]*(depth+forcing[i]*v[0]);
    }
    out[0]=v[1];
    out[1]=(applied-k*v[0]-c*v[1]-delta)/M;
    out[work]=delta*v[1];
  }
  for(let i=0;i<steps;i++){
    rate(values,a);for(let j=0;j<tmp.length;j++)tmp[j]=values[j]+h*a[j]/2;
    rate(tmp,b);for(let j=0;j<tmp.length;j++)tmp[j]=values[j]+h*b[j]/2;
    rate(tmp,d);for(let j=0;j<tmp.length;j++)tmp[j]=values[j]+h*d[j];
    rate(tmp,e);for(let j=0;j<tmp.length;j++)values[j]+=h*(a[j]+2*b[j]+2*d[j]+e[j])/6;
  }
  let load=0;
  for(let i=0;i<n;i++)load+=force[i]*values[i+2];
  return {stroke:values[0],xWave:values[modes+2],zWave:values[2],load,feedbackWork:values[work]};
}

function fixture(nx,nz,footprint,applied,couplingSubsteps){
  const dx=lx/nx,dz=lz/nz;
  return {nx,nz,dx,dz,gravity:g,density:rho,couplingSubsteps,depth:Array(nx*nz).fill(H),
    plate:{footprint,mass:M,stiffness:k,damping:c,preload:M*g+F0+applied}};
}
function run(options,checkRestore=false){
  const model=createHydrostaticPlate2D(options),{nx,nz,dx,dz}=options;
  let r,resumed,peakVolume=0;
  for(let i=0;i<ticks;i++){
    r=model.step(i);
    if(resumed)deepEqual(resumed.step(i),r);
    if(checkRestore&&i===10){
      const snapshot=JSON.parse(JSON.stringify(model.checkpoint(),(_k,v)=>v instanceof Float64Array?Array.from(v):v));
      resumed=createHydrostaticPlate2D({...options,snapshot});
    }
    const s=model.state(),volume=sum(s.water.depth)*dx*dz;
    peakVolume=Math.max(peakVolume,Math.abs(volume-basinArea*H));
    near(volume,basinArea*H,3e-13);
    near(sum(s.bedElevation)*dx*dz,plateArea*s.displacement,2e-15);
  }
  if(resumed)deepEqual(resumed.checkpoint(),model.checkpoint());
  const s=model.state();
  let xWave=0,zWave=0;
  for(let z=0;z<nz;z++)for(let x=0;x<nx;x++){
    const dh=s.water.depth[x+z*nx]-H;
    // Integrate the piecewise-constant numerical reconstruction exactly
    // against each normalized continuum mode, not centre point samples.
    xWave+=dh*dz*integral(x*dx,(x+1)*dx,1,lx)*2/basinArea;
    zWave+=dh*dx*integral(z*dz,(z+1)*dz,1,lz)*2/basinArea;
  }
  return {stroke:s.displacement,xWave,zWave,load:r.endpointWaterLoad-F0,
    feedbackWork:s.waterWork-F0*s.displacement,waterWork:s.waterWork,peakVolume};
}

test('spatial refinement toward independent two-axis continuum wave and plate-load reference',t=>{
  for(const [phase,x0,z0] of [['offset-a',.343,.427],['offset-b',.407,.491]]){
    const footprint=[x0,z0,x0+width,z0+length];
    for(const sign of [-1,1]){
      const oracle=modalOracle(footprint,sign,72,1200);
      const shorter=modalOracle(footprint,sign,48,900);
      for(const obs of ['xWave','zWave'])ok(Math.abs(oracle[obs])>1e-7);
      let finest=undefined,coarse,last={xWave:Infinity,zWave:Infinity,load:Infinity,feedbackWork:Infinity};
      for(const [nx,nz] of [[12,10],[24,20],[48,40],[96,80]]){
        const result=run(fixture(nx,nz,footprint,sign,8),nx===48);
        ok(sign*result.stroke>0&&sign*result.waterWork>0&&sign*result.load<0&&result.feedbackWork<0);
        const err=Object.fromEntries(Object.keys(last).map(obs=>[obs,Math.abs(result[obs]-oracle[obs])]));
        t.diagnostic(JSON.stringify({phase,sign,nx,nz,err,peakVolume:result.peakVolume,load:result.load}));
        if(!coarse)coarse=err;
        if(nx>=48)for(const [obs,e] of Object.entries(err))ok(e<last[obs],`${phase} ${nx} ${obs}: ${e} vs ${last[obs]}`);
        last=err;finest=result;
      }
      for(const obs of Object.keys(last))ok(last[obs]<.70*coarse[obs],`${phase} ${obs}: ${last[obs]} vs ${coarse[obs]}`);
      ok(last.xWave<1e-7&&last.zWave<8e-8,'both directional projections must resolve');
      const temporal=run(fixture(96,80,footprint,sign,4));
      const gaps={};
      for(const obs of Object.keys(last)){
        const temporalGap=Math.abs(finest[obs]-temporal[obs]),modalGap=Math.abs(oracle[obs]-shorter[obs]);
        gaps[obs]={temporalGap,modalGap};
        ok(Math.max(temporalGap,modalGap)<last[obs]*.5,`${phase} ${obs}: ${temporalGap}, ${modalGap} vs ${last[obs]}`);
      }
      t.diagnostic(JSON.stringify({phase,sign,gaps}));
    }
  }
});
