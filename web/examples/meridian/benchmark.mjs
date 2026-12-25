// node examples/meridian/benchmark.mjs [--gpu] [640 1280 ...] from web/
// Synchronized draw costs, including submission and a one-pixel read, in ms.
import assert from 'node:assert/strict';
import {inStudio} from './browser.mjs';

const args=process.argv.slice(2),gpu=args.includes('--gpu');
const widths=args.filter(arg=>arg!=='--gpu').map(Number);
if(!widths.length)widths.push(640,1280);
for(const w of widths)assert.ok(w>=320 && w<=3840 && w%16===0,'Use widths divisible by 16');
const result=await inStudio(async (page,chromium)=>{
  const {report,adapter}=await page.evaluate(({widths,gpu})=>{
    let adapter;
    const views=['full','noDepthOfField','noShadows'].map(name=>{
      const canvas=document.createElement('canvas');
      // Set attributes before createStudio obtains this same context.
      const gl=canvas.getContext('webgl2',{alpha:false,failIfMajorPerformanceCaveat:gpu,
        powerPreference:gpu?'high-performance':'default'});
      if(!gl)throw Error(gpu?'--gpu requires hardware WebGL 2. Context unavailable, CPU fallback disabled.'
        :'WebGL 2 unavailable');
      const device=Meridian.adapter(gl);
      if(gpu && device.kind!=='gpu')
        throw Error(`--gpu requires verifiable hardware. Found ${device.kind} (${device.renderer??'undisclosed adapter'}).`);
      if(adapter && adapter.renderer!==device.renderer)throw Error('Different renderers across benchmark views');
      adapter=device;
      const studio=Meridian.createStudio(canvas,{shadows:name!=='noShadows',depthOfField:name!=='noDepthOfField'});
      const pixel=new Uint8Array(4);
      function draw(tick){
        const start=performance.now();
        studio.draw(tick);
        gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);
        const elapsed=performance.now()-start;
        if(gl.isContextLost() || gl.getError())throw Error('WebGL draw failed');
        return Math.round(elapsed*100)/100;
      }
      return {name,studio,gl,draw};
    });
    const ticks=Array.from({length:12},(_,i)=>30+60*i);
    try{
      const report=widths.map(width=>{
        const height=width*9/16;
        for(const {studio,gl,draw} of views){
          studio.resize(width,height);
          if(gl.drawingBufferWidth!==width || gl.drawingBufferHeight!==height)throw Error('Unexpected resolution');
          for(const tick of [0,240,480])draw(tick);
        }
        // Rotate which variant runs first so one mode never gets all cold slots.
        const results=views.map(({name})=>({name,ms:[]}));
        for(const [i,tick] of ticks.entries()){
          for(let offset=0;offset<views.length;offset++){
            const j=(i+offset)%views.length;
            results[j].ms.push(views[j].draw(tick));
          }
        }
        for(const [i,row] of results.entries()){
          const sorted=[...row.ms].sort((a,b)=>a-b),mid=sorted.length/2;
          row.medianMS=(sorted[mid-1]+sorted[mid])/2;
          row.lastFrame=views[i].studio.stats();
        }
        return {width,height,ticks,results};
      });
      return {report,adapter};
    }finally{
      for(const {studio} of views)studio.dispose();
    }
  },{widths,gpu});
  return {chromium,renderer:gpu?adapter.renderer:'SwiftShader',adapter,report};
},{gpu});
console.log(JSON.stringify(result));
