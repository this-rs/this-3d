// Render the real shoreline optics twice at the same instant, removing
// just the shortest wave band on the second draw. No impact overlay.
import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {inBrowser} from './harness.mjs';

const output=process.argv.find(s=>s.startsWith('--out='))?.slice(6);
await inBrowser(async(page,gpu)=>{
  console.log(gpu);
  const frames=[];
  for(const time of [2.28,3.8,4.12,4.52]){
    const {png,...info}=await page.evaluate(({time,save})=>{
      const {view,exit,gl,canvas}=window.fixture;
      const width=960,height=540;
      view.resize(width,height);
      const {look}=exit(time);
      const water=view.inspectWater();
      function render(){
        const state=view.draw(1,look);
        if(!state.wet||state.under)throw Error('Missing water surface');
        const image=new Uint8Array(width*height*4);
        gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,image);
        return image;
      }
      const original=render();
      const png=save?canvas.toDataURL():undefined;
      const reference=water.withoutDrops(render);
      let pixels=0,peak=0,mm=0;
      for(let i=0;i<original.length;i+=4){
        let diff=0;
        for(let c=0;c<3;c++)diff=Math.max(diff,Math.abs(original[i+c]-reference[i+c]));
        if(diff>=10)pixels++;
        peak=Math.max(peak,diff);
      }
      for(let i=2;i<water.drops.length;i+=4)mm=Math.max(mm,Math.abs(water.drops[i])*1000);
      return {time,mm,pixels,peak,png};
    },{time,save:!!output});
    if(output)writeFileSync(join(output,'sortie-'+time+'.png'),Buffer.from(png.split(',')[1],'base64'));
    console.log(info);
    frames.push(info);
  }
  for(const info of frames){
    assert.ok(info.mm>.1&&info.mm<15,'expected a local capillary disturbance');
    assert.ok(info.pixels>20&&info.peak>30,'no visible return from the suit');
  }
});
