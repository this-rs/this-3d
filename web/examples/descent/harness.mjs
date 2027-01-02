import {buildSync} from 'esbuild';
import {chromium} from 'playwright-core';
import {engines} from '../../scripts/support/engines.mjs';
import assert from 'node:assert/strict';
import {inlineScans} from './offline.mjs';

export async function inBrowser(run,{lat=0,lon=0,orbitalStart=false,solarHour,solarDay,residentReflection=false}={}) {
  assert.ok(Number.isFinite(lat)&&Number.isFinite(lon));
  const bundle=buildSync({stdin:{contents:`
    import {createDescent} from './flight.js';
    import {worldFrame} from './world.js';
    import {createWalker} from './walk.js';
    import {createCrossing,createWaterExit} from './crossing.js';
    import {snowWalk} from './snow-walk.js';
    const canvas=document.querySelector('canvas');
    window.ready=createDescent(canvas,worldFrame(${lat},${lon}),{orbitalStart:${!!orbitalStart},solarHour:${JSON.stringify(solarHour)},solarDay:${JSON.stringify(solarDay)},residentReflection:${!!residentReflection}}).then(view=>{
      const walk=createWalker(view.walkHeight,view.obstacles,{swim:true});
      const beach=createWalker(view.walkHeight,view.obstacles,{swim:true,inertia:true});
      window.fixture={canvas,view,worldFrame,walk,beach,snowWalk,crossing:createCrossing(view),exit:createWaterExit(view),gl:canvas.getContext('webgl2')};
    });
  `,resolveDir:import.meta.dirname},define:inlineScans(),bundle:true,format:'iife',platform:'browser',write:false});
  const browser=await chromium.launch({executablePath:engines().blink?.browser,headless:true,
    args:process.argv.includes('--gpu')?['--enable-gpu','--disable-dev-shm-usage']:
      ['--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-dev-shm-usage']});
  try {
    const page=await browser.newPage({offline:true});
    const errors=[];
    page.on('pageerror',err=>errors.push(err.message));
    page.on('console',message=>{if(message.type()==='error')errors.push(message.text());});
    await page.setContent('<canvas></canvas>');
    await page.evaluate(()=>{
      const link=WebGL2RenderingContext.prototype.linkProgram;
      window.linked=[];
      WebGL2RenderingContext.prototype.linkProgram=function(program){
        window.linked.push(program);
        return link.apply(this,arguments);
      };
    });
    await page.addScriptTag({content:bundle.outputFiles[0].text});
    await page.evaluate(()=>window.ready);
    assert.deepEqual(errors,[]);
    const gpu=await page.evaluate(()=>{
      const {gl,view}=window.fixture;
      const extension=gl.getExtension('WEBGL_debug_renderer_info');
      return {hdr:view.hdr,driver:gl.getParameter(extension?.UNMASKED_RENDERER_WEBGL??gl.RENDERER),samples:gl.getParameter(gl.SAMPLES)};
    });
    if(process.argv.includes('--gpu') && /swiftshader|llvmpipe|softpipe|software/i.test(gpu.driver))
      throw Error('A hardware driver was requested, got '+gpu.driver);
    const result=await run(page,{...gpu,browser:browser.version()});
    // The software driver takes 32 textures in a program, a phone or a
    // Mac no more than 16. There, one too many is a surface that is gone.
    const [most]=await page.evaluate(()=>{
      const {gl}=window.fixture;
      return window.linked.filter(program=>gl.isProgram(program)&&gl.getProgramParameter(program,gl.LINK_STATUS)).map(program=>{
        const names=[];
        for(let i=0;i<gl.getProgramParameter(program,gl.ACTIVE_UNIFORMS);i++){
          const {name,size,type}=gl.getActiveUniform(program,i),kind=type&0xffff;
          // SAMPLER_2D to SAMPLER_2D_SHADOW, the arrays and the integers.
          if(kind>=0x8b5e&&kind<=0x8b62||kind>=0x8dc1&&kind<=0x8dc5||kind>=0x8dca&&kind<=0x8dd7)
            for(let k=0;k<size;k++)names.push(name);
        }
        return names;
      }).sort((a,b)=>b.length-a.length);
    });
    assert.ok(most.length<=16,most.length+' textures in one program: '+most.join(' '));
    const error=await page.evaluate(()=>{
      const {view,gl}=window.fixture;
      view.dispose();
      return gl.isContextLost() || gl.getError();
    });
    assert.equal(error,0);
    assert.deepEqual(errors,[]);
    return result;
  } finally {await browser.close();}
}
