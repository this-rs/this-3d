import {test} from 'node:test';
import {ok} from 'node:assert/strict';
import {createCloudField} from '../examples/descent/software-clouds.js';
import {radius} from '../examples/descent/site.js';
import {worldFrame} from '../examples/descent/world.js';

// A period check misses two crossing trains of cells with similar
// but not identical spacing. Measure the fourth angular harmonic of
// spectral power: orthogonal directions reinforce one another, while
// rotating the entire picture leaves its magnitude unchanged.
function crossedPower(pixels,n) {
  const edge=n/8, taper=Float64Array.from({length:n},(_,i)=>.5-.5*Math.cos(i*2*Math.PI/(n-1)));
  const real=new Float64Array(n),imag=new Float64Array(n);
  let a=0,b=0,total=0;
  // Separable Fourier transform of a Hann-windowed image. Real input
  // has conjugate symmetry, so only visit one half of the annulus.
  for(let k=0;k<edge;k++){
    real.fill(0);imag.fill(0);
    for(let i=0;i<n;i++){
      const x=Math.cos(2*Math.PI*k*i/n)*taper[i],y=Math.sin(2*Math.PI*k*i/n)*taper[i];
      for(let j=0;j<n;j++){
        const v=pixels[j*n+i]*taper[j];
        real[j]+=v*x;imag[j]+=v*y;
      }
    }
    for(let l=1-edge;l<edge;l++){
      const r=Math.hypot(k,l);
      if(r<=n/24||r>=edge||(k===0&&l<0))continue;
      let x=0,y=0;
      for(let j=0;j<n;j++){
        const u=Math.cos(2*Math.PI*l*j/n),v=Math.sin(2*Math.PI*l*j/n);
        x+=u*real[j]-v*imag[j];y+=u*imag[j]+v*real[j];
      }
      const power=x*x+y*y,angle=4*Math.atan2(l,k);
      a+=power*Math.cos(angle);b+=power*Math.sin(angle);total+=power;
    }
  }
  return {ratio:Math.hypot(a,b)/total,total};
}

test('convective cells avoid a crossed grid at intermediate zooms',()=>{
  // The half-size pass projects these 8–24 sample wavelengths onto
  // 16–48 display pixels. Keep contrast in the same frequency band.
  const n=128,pixels=new Float64Array(n*n),out=new Float64Array(4);
  const {trace}=createCloudField();
  for(const [lat,lon] of [[0,0],[30,20],[-39,38],[39,-141]])for(const step of [1200,2200]){
    const [ex,ey,ez,x,y,z,sx,sy,sz]=worldFrame(lat,lon).basis;
    const height=step*500+7200,eye=radius+height;
    for(let j=0;j<n;j++)for(let i=0;i<n;i++){
      const u=(i-n/2)*step,v=(j-n/2)*step;
      trace(eye*x+ex*u+sx*v,eye*y+ey*u+sy*v,eye*z+ez*u+sz*v,-x,-y,-z,height,1/500,out);
      pixels[j*n+i]=1-out[3];
    }
    const {ratio,total}=crossedPower(pixels,n);
    ok(ratio<.235,'Crossed structure at '+[lat,lon,step]+': '+ratio);
    ok(total>1e5,'Lost cloud contrast at '+[lat,lon,step]);
  }
});
