// Sweep two mirror texel phases at two distances. Compare the brightest
// row at the bank to its immediate surroundings on the same frame.
import assert from 'node:assert/strict';
import {inBrowser} from './harness.mjs';
import {fov,route} from './site.js';

const wind=process.argv.includes('--wind');
const width=Number(process.argv[2]??960),height=width*9/16;
assert.ok([960,1280,1920].includes(width));
const result=await inBrowser(async(page,gpu)=>{
  const {frames,leaks}=await page.evaluate(({width,height,fov,pitch,wind})=>{
    const {view,gl}=window.fixture;
    view.resize(width,height);
    const focal=height*.5/Math.tan(fov*Math.PI/360);
    // Central valley, excluding the foreground branches on either side.
    const lo=Math.floor(.36*width),n=Math.floor(.4*width),k=10;
    const series=[];
    for(const z of [0,-15]){
      const measurements=[];
      for(let i=0;i<8;i++){
        const horizon=height/2+(i-8)*.25;
        const tilt=Math.atan((horizon-height/2)/focal);
        view.draw(1,{pitch:tilt-pitch,z,time:wind?i*.57:0});
        const bytes=new Uint8Array(4*n*k);
        gl.readPixels(lo,height-Math.round(horizon)-k/2,n,k,gl.RGBA,gl.UNSIGNED_BYTE,bytes);
        const lum=[];
        for(let j=0;j<k;j++){
          let l=0;
          for(let x=0;x<n;x++){
            const offset=((k-1-j)*n+x)*4;
            l+=.2126*bytes[offset]+.7152*bytes[offset+1]+.0722*bytes[offset+2];
          }
          lum.push(Math.round(100*l/n)/100);
        }
        measurements.push({horizon,lum});
      }
      series.push({z,measurements});
    }
    // At swimming height, mixed deep/dry triangles used to project
    // wedges of reflected sky up the shadowed wall behind the islands.
    // Inspect the wall above the horizon, excluding glints on the water.
    const w=Math.round(width*.23),h=Math.round(height*.08);
    const wall=new Uint8Array(4*w*h);
    view.draw(1,{z:-61,yaw:-.81,pitch:.10,time:1,wetsuit:true,elapsed:0});
    gl.readPixels(Math.round(width*.65),Math.round(height*.52),w,h,gl.RGBA,gl.UNSIGNED_BYTE,wall);
    let leaks=0;
    for(let k=0;k<wall.length;k+=4)
      if(Math.min(wall[k],wall[k+1],wall[k+2])>184)leaks++;
    return {frames:series,leaks};
  },{width,height,fov,pitch:route(1).pitch,wind});
  for(const sample of frames) {
    const peaks=sample.measurements.map(({lum})=>Math.max(...lum.slice(4,9))-(lum[1]+lum[9])/2);
    sample.peak=Math.max(...peaks);
    sample.range=sample.peak-Math.min(...peaks);
  }
  return {width,height,...gpu,wind,frames,leaks};
});
console.log(JSON.stringify(result,null,2));
assert.equal(result.leaks,0,'Reflected sky above the island waterline');
for(const {z,peak,range,measurements} of result.frames){
  assert.ok(measurements.every(({lum})=>lum.every(l=>l>10 && l<175)),'Missing shoreline');
  assert.ok(peak<4 && range<3,'Unstable waterline at z='+z);
}
