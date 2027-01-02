// A row average hides isolated flashes at the far ends of the shore.
// Exercise the actual lake shot at 1080p, through two pixel phases and
// four wind states. Read the framebuffer before any video compression.
import assert from 'node:assert/strict';
import {inBrowser} from './harness.mjs';
import {fov,route} from './site.js';

const width=1920,height=1080;
const result=await inBrowser(async(page,gpu)=>{
  const data=await page.evaluate(({width,height,fov,tilt})=>{
    const {view,gl}=window.fixture;
    view.resize(width,height);
    const focal=height*.5/Math.tan(fov*Math.PI/360);
    const top=Math.round(height*.5+focal*Math.tan(tilt))-5;
    const n=15;
    const row=new Uint8Array(width*n*4);
    const near=new Uint8Array(384*32*4);
    const windows=[[0,width],[190,290],[1850,width]];
    const poses=Array.from({length:9},(_,i)=>[(i-4)/4,0]);
    poses.push([0,1.3],[0,2.7],[0,3.8]);
    const luma=(pixels,k)=>.2126*pixels[k]+.7152*pixels[k+1]+.0722*pixels[k+2];
    let ref,base;
    return poses.map(([offset,time])=>{
      const pitch=Math.atan(Math.tan(tilt)+offset/focal)-tilt;
      // The window straddles the horizon. At 3.8 s a gull's wing
      // crosses it above the lake. Hold only the birds at the reference
      // pose so that every pixel remains in the wind comparison.
      view.draw(1,{x:1,z:-18,pitch,time,faunaTime:0});
      gl.readPixels(0,height-top-n,width,n,gl.RGBA,gl.UNSIGNED_BYTE,row);
      if(offset===0) {
        gl.readPixels(128,height-554,384,32,gl.RGBA,gl.UNSIGNED_BYTE,near);
        ref??=row.slice();
        base??=near.slice();
      }
      if(gl.getError() || gl.isContextLost())throw Error('Missing WebGL frame');
      let wind=0,ripples=0,mean=0;
      const peaks=windows.map(([a,b],index)=>{
        let peak=0;
        for(let j=1;j<n-1;j++)for(let x=a;x<b;x++) {
          const k=4*(j*width+x),l=luma(row,k);
          peak=Math.max(peak,l-.5*(luma(row,k-4*width)+luma(row,k+4*width)));
          if(index===0) {
            mean+=l;
            if(time)wind=Math.max(wind,Math.abs(l-luma(ref,k)));
          }
        }
        return peak;
      });
      if(time)for(let k=0;k<near.length;k+=4)ripples+=Math.abs(luma(near,k)-luma(base,k));
      return {offset,time,peaks,mean:mean/(width*(n-2)),wind,ripples:ripples*4/near.length};
    });
  },{width,height,fov,tilt:route(1).pitch});
  return {width,height,...gpu,data};
});
console.log(JSON.stringify(result,null,2));
for(const {peaks:[full,left,right],mean,time,wind,ripples} of result.data) {
  assert.ok(mean>10 && mean<175,'Missing shore');
  assert.ok(full<32 && left<20 && right<20,'Isolated flash at the bank');
  if(time) {
    assert.ok(wind<4,'Distant ripples alias across the shore');
    assert.ok(ripples>.5,'Wind must still move the foreground reflection');
  }
}
