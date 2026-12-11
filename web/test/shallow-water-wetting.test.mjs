import {deepEqual,equal,ok,throws} from 'node:assert/strict';
import test from 'node:test';
import {createShallowWater1D} from '@this-rs/3d/shallow-water';

test('strict wet mode stays the default; dry means exactly zero discharge',()=>{
  const base={cellWidth:1,depth:[1,0,0]};
  for(const allowDry of [undefined,false])throws(()=>createShallowWater1D({...base,allowDry}),/wet depth and speed/);
  for(const allowDry of [null,1,'true'])throws(()=>createShallowWater1D({...base,allowDry}),/allowDry/);
  throws(()=>createShallowWater1D({...base,allowDry:true,discharge:[0,1e-20,0]}),/admissible discharge/);
  throws(()=>createShallowWater1D({...base,allowDry:true,depth:[1,-1e-20,0]}),/nonnegative depth/);

  const wet={cellWidth:.08,depth:[.65,1.2,.95],discharge:[.1,-.03,.3]};
  const legacy=createShallowWater1D(wet),explicit=createShallowWater1D({...wet,allowDry:false});
  for(let i=0;i<100;i++){
    deepEqual(legacy.advance(.015),explicit.advance(.015));
    deepEqual(legacy.state(),explicit.state());
  }

  for(const boundary of ['periodic','reflecting']){
    const dry=createShallowWater1D({cellWidth:1,depth:[0,0,0],allowDry:true,boundary});
    deepEqual(dry.advance(60),{time:60,substeps:1});
    deepEqual(dry.state(),{time:60,depth:new Float64Array(3),discharge:new Float64Array(3)});
  }
});

test('one known wet/dry flux moves mass without creating a water film',()=>{
  const channel=createShallowWater1D({cellWidth:1,gravity:1,boundary:'reflecting',depth:[1,0,0],allowDry:true});
  // At the first interior face, Rusanov flux is [1/2,1/4]; the
  // closed left wall supplies pressure flux [0,1/2], the right is dry.
  deepEqual(channel.advance(.125),{time:.125,substeps:1});
  deepEqual(channel.state(),{time:.125,depth:new Float64Array([.9375,.0625,0]),
    discharge:new Float64Array([.03125,.03125,0])});
});

test('periodic wet/dry transport is nonnegative, conservative and atomic on rejection',()=>{
  const channel=createShallowWater1D({cellWidth:.05,depth:[1.2,0,0,.8,0,0],
    discharge:[.3,0,0,-.15,0,0],allowDry:true});
  const sum=values=>values.reduce((a,b)=>a+b,0);
  const initial=channel.state();
  throws(()=>channel.advance(60),/CFL substep budget/);
  deepEqual(channel.state(),initial);
  for(let i=0;i<40;i++){
    channel.advance(.01);
    const {depth,discharge}=channel.state();
    ok(depth.every(h=>h>=0));
    ok(Math.abs(sum(depth)-2)<1e-12 && Math.abs(sum(discharge)-.15)<1e-12);
  }
  ok(channel.state().depth.every(h=>h>0));
});

test('Ritter dry-bed dam break: cell averages and a wetting contour improve under refinement',()=>{
  // Delestre et al., SWASHES §4.1.2, https://doi.org/10.1002/fld.3741
  const g=9.81,H=.005,x0=5,L=10,T=6,c0=Math.sqrt(g*H);
  const tail=x0-T*c0,tip=x0+2*T*c0;
  const point=x=>{
    if(x<=tail)return [H,0];
    if(x>=tip)return [0,0];
    const xi=(x-x0)/T,h=(2*c0-xi)**2/(9*g);
    return [h,h*(2/3)*(xi+c0)];
  };
  function exactAverage(a,b){
    const cuts=[a,...[tail,tip].filter(x=>x>a&&x<b),b];
    const area=[0,0];
    // Integrate each smooth segment exactly: h quadratic, q cubic.
    for(let i=1;i<cuts.length;i++){
      const lo=cuts[i-1],hi=cuts[i];
      const f=point(lo),m=point((lo+hi)/2),z=point(hi);
      for(let j=0;j<2;j++)area[j]+=(hi-lo)*(f[j]+4*m[j]+z[j])/6;
    }
    return area.map(v=>v/(b-a));
  }
  const threshold=.0002;
  const analyticContour=x0+T*(2*c0-3*Math.sqrt(g*threshold));
  function run(n){
    const dx=L/n,depth=Array.from({length:n},(_,i)=>i<n/2?H:0);
    const channel=createShallowWater1D({cellWidth:dx,gravity:g,depth,boundary:'reflecting',allowDry:true});
    for(let i=0;i<60;i++){
      channel.advance(.1);
      const {depth:h,discharge:q}=channel.state();
      ok(h.every((v,j)=>v>=0&&(v!==0||q[j]===0)));
      ok(Math.abs(h.reduce((a,b)=>a+b*dx,0)-.025)<1e-12);
    }
    const {time,depth:h,discharge:q}=channel.state();
    ok(Math.abs(time-T)<1e-12);
    const l1=[0,0];
    for(let i=0;i<n;i++){
      const ref=exactAverage(i*dx,(i+1)*dx);
      l1[0]+=Math.abs(h[i]-ref[0])/n;
      l1[1]+=Math.abs(q[i]-ref[1])/n;
    }
    const contour=(h.findLastIndex(v=>v>=threshold)+.5)*dx;
    return {l1,contourError:Math.abs(contour-analyticContour)};
  }
  const coarse=run(100),fine=run(800);
  ok(fine.l1[0]<.35*coarse.l1[0]&&fine.l1[0]<2.5e-5,JSON.stringify({coarse,fine}));
  ok(fine.l1[1]<.35*coarse.l1[1]&&fine.l1[1]<4e-6,JSON.stringify({coarse,fine}));
  ok(fine.contourError<.07&&fine.contourError<.35*coarse.contourError,JSON.stringify({coarse,fine}));
  console.log('Ritter cell-average MAE [depth m, discharge m²/s], 0.2 mm contour error (m):',{coarse,fine});
});
