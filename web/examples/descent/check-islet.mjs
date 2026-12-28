// An isolated texel of reflected land must not cover an entire strip
// of water when the eye shifts by half a pixel.
import assert from 'node:assert/strict';
import {inBrowser} from './harness.mjs';
import {sceneStart} from './scene-start.js';
import {fov} from './site.js';

await inBrowser(async(page,gpu)=>{
  const data=await page.evaluate(({pose,fov})=>{
    const {view,gl}=window.fixture,frames=[];
    for(const [w,h] of [[1160,652],[1184,960]]){
      view.resize(w,h);
      const f=h*.5/Math.tan(fov*Math.PI/360);
      for(const shift of [0,.5,1,1.5]){
        const {eyeY}=view.draw(1,{...pose,thirdPerson:pose.third,footContact:true,
          pitch:pose.pitch+shift/f,time:0,weatherTime:96480,inspectFall:'hail'});
        // The island lies about 1.85 km away, .08 rad right of centre.
        // Start on the last possible row of land, then sample the water.
        const tilt=view.camera.rotation.x;
        const edge=h/2+f*Math.tan(tilt)+f*eyeY/1850/Math.cos(tilt)**2;
        const cx=Math.round(w/2+f*.08),width=Math.round(f*.18),height=10;
        const bytes=new Uint8Array(4*width*height);
        gl.readPixels(cx-(width>>1),h-Math.floor(edge)+3-height,width,height,gl.RGBA,gl.UNSIGNED_BYTE,bytes);
        if(gl.getError()||gl.isContextLost())throw Error('Missing WebGL frame');
        let island=0,bar=0,shade=0;
        // Red separates the warm dark shore from the bright sky reflection.
        for(let y=-3;y<=6;y++){
          let run=0;
          for(let x=0;x<width;x++){
            const red=bytes[4*((6-y)*width+x)];
            run=red<126?run+1:0;
            if(y<=0)island=Math.max(island,run);
            else bar=Math.max(bar,run);
            if(y===1)shade+=Math.max(0,177-red)/width;
          }
        }
        frames.push({w,h,shift,width,island,bar,shade});
      }
    }
    return frames;
  },{pose:sceneStart('#ilot'),fov});
  console.log(gpu);
  console.table(data);
  for(const {width,island,bar,shade} of data){
    assert.ok(island>width*.3,'Missing island');
    assert.ok(bar<width*.1,'Opaque bar beneath the island');
    assert.ok(shade>1 && shade<21,'Missing or opaque reflection');
  }
},{lat:-19.7789168,lon:12.5719098,solarHour:12,solarDay:80});
