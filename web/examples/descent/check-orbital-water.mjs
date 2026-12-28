// Noon, equinox, normal incidence. The specular peak is entirely over
// water. A repeated ripple tile produces strong displaced copies of
// the fine structure of the glint, even when the average colour is fine.
import assert from 'node:assert/strict';
import {inBrowser} from './harness.mjs';

const width=128;
function analyse(pixels){
  const high=new Float64Array(width**2);
  // Remove the radial envelope. The 26-pixel margin covers all shifts
  // plus a two-pixel blur on either side of the centre patch.
  for(let y=2;y<width-2;y++)for(let x=2;x<width-2;x++){
    let sum=0;
    for(let j=-2;j<=2;j++)for(let i=-2;i<=2;i++)
      sum+=pixels[(y+j)*width+x+i];
    high[y*width+x]=pixels[y*width+x]-sum/25;
  }
  let peak=0,contrast=0;
  for(let y=0;y<=24;y++)for(let x=-24;x<=24;x++){
    const d=x*x+y*y;
    if(d<=16||d>576)continue;
    let aa=0,ab=0,bb=0;
    for(let j=26;j<102;j++)for(let i=26;i<102;i++){
      const a=high[j*width+i],b=high[(j+y)*width+i+x];
      aa+=a*a;ab+=a*b;bb+=b*b;
    }
    contrast=Math.sqrt(aa)/76;
    peak=Math.max(peak,ab/Math.sqrt(aa*bb));
  }
  return {peak,contrast};
}

await inBrowser(async page=>{
  await page.evaluate(()=>window.fixture.view.resize(960,540));
  const read=(progress,time=0)=>page.evaluate(([progress,time,w])=>{
    const {view,gl}=window.fixture;
    view.draw(progress,{...view.spawn,yaw:0,pitch:0,time,weatherTime:0});
    const bytes=new Uint8Array(w*w*4);
    gl.readPixels((gl.drawingBufferWidth-w)/2,(gl.drawingBufferHeight-w)/2,w,w,gl.RGBA,gl.UNSIGNED_BYTE,bytes);
    return Array.from({length:w*w},(_,i)=>(54*bytes[4*i]+183*bytes[4*i+1]+19*bytes[4*i+2])/256);
  },[progress,time,width]);
  let start;
  for(const progress of [.24,.28,.31,.34]){
    const pixels=await read(progress);
    if(progress===.31)start=pixels;
    const {peak,contrast}=analyse(pixels);
    console.log({progress,peak,contrast});
    assert.ok(contrast>.65,'the reflection must retain resolved wind patches');
    assert.ok(peak<.5,'displaced copies of the specular texture');
  }
  const drift=await read(.31,240);
  const delta=p=>p.reduce((s,v,i)=>s+Math.abs(v-start[i]),0)/p.length;
  assert.ok(delta(drift)>1,'the wind must still move');
  assert.ok(delta(await read(.31))<.5,'zoom and seek must recover the same glint');
},{lat:0,lon:10,solarHour:12-10/15,solarDay:80,orbitalStart:true});
