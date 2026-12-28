// Fixed nadir views of one coastal woodland. Measure the tiling peaks
// of the projected vegetation fields on the final WebGL surface.
import assert from 'node:assert/strict';
import {inBrowser} from './harness.mjs';

await inBrowser(async page=>{
  const series=await page.evaluate(()=>{
    const {view,gl}=window.fixture;
    const w=832,h=468;
    view.resize(w,h);
    const bytes=new Uint8Array(4*w*h);
    function render(progress){
      view.draw(progress,{pitch:-Math.PI/2,weatherTime:0,time:0});
      gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,bytes);
      if(gl.getError()||gl.isContextLost())throw Error('Missing canopy');
      const tone=new Float32Array(w*h);
      for(let i=0;i<tone.length;i++)
        tone[i]=(bytes[4*i]+bytes[4*i+1]+bytes[4*i+2])/3;
      return tone;
    }
    // Remove the slow change of lighting across the mountainside.
    // Keep an untouched margin for the filter and both translations.
    function detail(tone){
      const q=new Float32Array(tone.length),a=8*w+8,b=8*w-8;
      for(let i=a;i<q.length-a;i++)
        q[i]=tone[i]-.25*(tone[i-a]+tone[i+a]+tone[i-b]+tone[i+b]);
      return q;
    }
    // At 54 degrees vertical FOV these translations correspond to
    // 211 m, 33 m and the rotated 12.1 m lattice, respectively.
    return [[.53,35,0],[.61,21,0],[.65,42,0],[.69,24,18],[.71,35,26]].map(([p,x,y])=>{
      const a=render(p),q=detail(a);
      function correlation(offset){
        let l=0,r=0,lr=0,n=0;
        for(let j=56;j<h-56;j++)for(let i=56;i<w-56;i++){
          const k=i+j*w,u=q[k],v=q[k+offset];
          l+=u*u;r+=v*v;lr+=u*v;n++;
        }
        return {r:lr/Math.sqrt(l*r),sigma:Math.sqrt(l/n)};
      }
      const first=correlation(x+y*w),second=correlation(y-x*w);
      // Fractional-pixel movement should retain the same patches.
      const b=render(p+.000001);
      let step=0;
      for(let i=0;i<a.length;i++)step+=Math.abs(a[i]-b[i]);
      return {p,r:first.r,s:second.r,sigma:first.sigma,step:step/a.length};
    });
  });
  console.table(series);
  for(const {p,r,s,sigma,step} of series){
    assert.ok(sigma>5,'Lost canopy contrast at '+p);
    assert.ok(Math.max(Math.abs(r),Math.abs(s))<.055,'Repeated vegetation at '+p);
    assert.ok(step<.1*sigma,'Unstable canopy at '+p);
  }
},{lat:39,lon:-84,orbitalStart:true});
