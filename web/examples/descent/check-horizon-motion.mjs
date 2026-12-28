// A rolling landmark is a better control than comparing fixed screen
// pixels. Follow its shore through the real benchmark's ascent and return.
import assert from 'node:assert/strict';
import {inBrowser} from './harness.mjs';
import {horizonMotion} from './horizon-motion.js';
import {fov} from './site.js';

const frames=[];
for(let i=0;i<10;i++){
  // Two neighbouring poses at a nominal 60 Hz. This tests the image,
  // not frame throughput, which is measured by #mesure-ilot.
  frames.push(horizonMotion(i/2),horizonMotion(i/2+1/60));
}
frames.push(horizonMotion(5));

await inBrowser(async(page,gpu)=>{
  console.log(gpu);
  const data=await page.evaluate(({frames,fov})=>{
    const {view,gl}=window.fixture;
    const w=960,h=540,f=h*.5/Math.tan(fov*Math.PI/360);
    view.resize(w,h);
    return frames.map(({progress,look})=>{
      // Keep birds out of the measurement while waves and wind evolve.
      const {eyeY}=view.draw(progress,{...look,faunaTime:0});
      const tilt=view.camera.rotation.x;
      const z=view.camera.position.z+8;
      const bearing=look.yaw-1.47+.08-z/1850;
      const cx=Math.round(w/2+f*Math.tan(bearing)/Math.cos(tilt));
      const edge=Math.floor(h/2+f*Math.tan(tilt)+f*eyeY/1850/Math.cos(tilt)**2);
      // The tree on the left crosses the outskirts of the island.
      // Read the central 36 pixels, from four above to five below.
      const width=36,bytes=new Uint8Array(4*width*10);
      gl.readPixels(cx-width/2,h-edge-6,width,10,gl.RGBA,gl.UNSIGNED_BYTE,bytes);
      if(gl.getError()||gl.isContextLost())throw Error('Missing WebGL frame');
      const coast=new Float32Array(width),water=new Float32Array(width);
      let bar=0,peak=0;
      for(let y=-4;y<=5;y++){
        let run=0;
        for(let x=0;x<width;x++){
          const red=bytes[4*((5-y)*width+x)];
          // Integrate over rows so a subpixel shift of the silhouette
          // doesn't count as a change of its contrast.
          // The projected range is only approximate. At the top of
          // the ascent even row +1 can straddle the shore. Count its
          // coverage with the silhouette but still reject opaque runs.
          const shade=Math.max(0,177-red);
          if(y<=1)coast[x]+=shade;
          else water[x]+=shade;
          if(y>0){
            peak=Math.max(peak,red);
            run=red<126?run+1:0;
            bar=Math.max(bar,run);
          }
        }
      }
      // The foreground sapling sweeps across a few columns. Keep the
      // untrimmed peak and run tests to catch narrow flashes and bars.
      const middle=a=>a.sort().subarray(4,width-4).reduce((s,v)=>s+v,0)/(width-8);
      return {time:look.time,cx,edge,land:middle(coast),reflection:middle(water),bar,peak};
    });
  },{frames,fov});
  console.table(data);
  for(const {land,reflection,bar,peak} of data){
    assert.ok(land>85,'The island vanished');
    assert.ok(bar<8 && reflection<18,'Dark band on the water');
    assert.ok(peak<211,'Flash on the water');
  }
  assert.ok(data.some(p=>p.reflection>2),'The reflection vanished');
  for(let i=1;i<data.length;i+=2){
    const a=data[i-1],b=data[i];
    assert.ok(Math.abs(a.land-b.land)<32,'Island flicker at '+a.time);
    assert.ok(Math.abs(a.reflection-b.reflection)<16,'Reflection flicker at '+a.time);
  }
  assert.ok(Math.abs(data[0].land-data.at(-1).land)<5,'Island changed on return');
},{lat:-19.7789168,lon:12.5719098,solarHour:12,solarDay:80});
