import {test} from 'node:test';
import {deepEqual,equal,ok,throws} from 'node:assert/strict';
import {surfaceBands,solveSurfaceDetail} from '../presentation/surface-detail.js';
import {reliefChart,plate,chip} from '../examples/descent/relief-material.js';
import {worldFrame} from '../examples/descent/world.js';
import {radius} from '../examples/descent/site.js';
import {onSphere} from '../presentation/planet-rings.js';

test('material detail follows projected width, retiring frequencies before aliasing',()=>{
  for(const span of [-.001,Infinity,NaN])throws(()=>solveSurfaceDetail(span),RangeError);
  const widths=Object.entries(surfaceBands);
  for(const [name,width] of widths){
    equal(solveSurfaceDetail(width/8)[name],1);
    equal(solveSurfaceDetail(width*.5)[name],0);
    equal(solveSurfaceDetail(width*.3125)[name],.5);
    let last=1;
    for(let i=0;i<=512;i++){
      const span=i*width/1024,level=solveSurfaceDetail(span)[name];
      ok(level<=last&&last-level<.0041);
      last=level;
    }
  }
  // An equal ratio of physical size to pixel width gets the same budget.
  for(const ratio of [.125,.27,.39,.45,.5]){
    const responses=widths.map(([name,width])=>solveSurfaceDetail(width*ratio)[name]);
    ok(Math.max(...responses)-Math.min(...responses)<1e-12);
  }
  deepEqual(solveSurfaceDetail(1),Object.fromEntries(widths.map(([name])=>[name,0])));
});

const residual=t=>Math.abs(t-Math.round(t));
const shift=(frame,point)=>[0,1,2].map(i=>point.reduce((acc,x,k)=>acc+x*frame.basis[i+3*k],0));

test('centimetre detail stays on the same planet point through changes of tangent frame',()=>{
  for(let lat=-90;lat<=90;lat+=10)for(let lon=-180;lon<=180;lon+=10){
    const frame=worldFrame(lat,lon),origin=reliefChart(frame);
    for(const [x,z,height] of [[-.007,.012,1.3],[81,-139,4823],[-210,323,778]]){
      const other=frame.location(x,radius-(x*x+z*z)/(4*radius),z);
      const next=worldFrame(other.lat,other.lon),target=reliefChart(next);
      const d=shift(frame,onSphere(x,z,height,radius));
      for(const [key,scale] of [['chipOrigin',chip],['plateOrigin',plate]]){
        for(let i=0;i<3;i++){
          const a=origin[key].value[i]+d[i]/scale;
          const b=target[key].value[i]+next.basis[3+i]*height/scale;
          ok(residual(a-b)*scale<.000001,key+' '+lat+' '+lon);
        }
      }
      // Reference the local projection against a fresh double-precision
      // split at the destination, including both chart crossings.
      const [u,v,w]=frame.basis.slice(3,6);
      const [dx,dy,dz]=shift(frame,onSphere(x,z,0,radius));
      const y=v*radius+dy;
      const da=y*v<0?Math.abs(y)-Math.abs(v)*radius:y>=0?dy:-dy;
      const a=2*(dx-u*da/(1+Math.abs(v)))/(1+Math.abs(y)/radius)+.5*(dy-da)/radius*730931;
      const b=2*(dz-w*da/(1+Math.abs(v)))/(1+Math.abs(y)/radius)+.5*(dy-da)/radius*445347;
      const s=(a-.41*b)/2670,t=(b+.35*a)/2670;
      const shifts={foldOrigin:[s,t,.787*s-.673*t,.673*s+.787*t],
        faultOrigin:[(.826*a-.563*b)/131300,(.563*a+.826*b)/165700]};
      for(const [key,offsets] of Object.entries(shifts)){
        offsets.forEach((offset,i)=>ok(residual(origin[key].value[i]+offset-target[key].value[i])<5e-8));
      }
    }
  }
});
