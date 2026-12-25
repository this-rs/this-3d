// node examples/meridian/benchmark.mjs [640 1280 ...] from web/
// Synchronized draw costs, including submission and a one-pixel read, in ms.
import assert from 'node:assert/strict';
import {inStudio} from './browser.mjs';

const widths=process.argv.slice(2).map(Number);
if(!widths.length)widths.push(640,1280);
for(const w of widths)assert.ok(w>=320 && w<=3840 && w%16===0,'Use widths divisible by 16');
const result=await inStudio(async (page,chromium)=>{
  const report=await page.evaluate(widths=>{
    const views=['full','noDepthOfField','noShadows'].map(name=>{
      const canvas=document.createElement('canvas');
      const studio=Meridian.createStudio(canvas,{shadows:name!=='noShadows',depthOfField:name!=='noDepthOfField'});
      const gl=canvas.getContext('webgl2'), pixel=new Uint8Array(4);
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
      return widths.map(width=>{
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
    }finally{
      for(const {studio} of views)studio.dispose();
    }
  },widths);
  return {chromium,renderer:'SwiftShader',report};
});
console.log(JSON.stringify(result));
