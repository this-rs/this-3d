// Rebuild the three reference frames offline, in a separate directory.
import {createHash} from 'node:crypto';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {buildSync} from 'esbuild';
import {chromium} from 'playwright-core';
import {engines} from '../../scripts/support/engines.mjs';

const destination=process.argv[2];
if(!destination)throw Error('Usage: node examples/orbit/capture.mjs directory');
await mkdir(destination,{recursive:true});
const bundle=buildSync({entryPoints:[resolve(import.meta.dirname,'flight.js')],
  bundle:true,platform:'browser',format:'iife',globalName:'Orbit',write:false,minify:true});
const browser=await chromium.launch({executablePath:engines().blink?.browser,headless:true,
  args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
try{
  const page=await browser.newPage({offline:true});
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.on('console',message=>{if(message.type()==='error')errors.push(message.text());});
  await page.addScriptTag({content:bundle.outputFiles[0].text});
  const {version:three}=JSON.parse(await readFile(new URL('../../node_modules/three/package.json',import.meta.url)));
  const meta={chromium:browser.version(),three,width:1600,height:900,quality:.925,frames:[]};
  const info=await page.evaluate(({width,height,quality})=>{
    const canvas=document.createElement('canvas'),view=Orbit.createFlight(canvas);
    view.resize(width,height);
    const gl=canvas.getContext('webgl2');
    const debug=gl.getExtension('WEBGL_debug_renderer_info');
    window.capture=tick=>{
      view.draw(tick);
      if(gl.isContextLost()||gl.getError())throw Error('WebGL capture failed');
      return canvas.toDataURL('image/jpeg',quality).split(',')[1];
    };
    return {renderer:gl.getParameter(debug?debug.UNMASKED_RENDERER_WEBGL:gl.RENDERER),
      samples:gl.getParameter(gl.SAMPLES)};
  },meta);
  for(const [name,tick] of [['anneaux',165],['survol',360],['eclipse',692]]){
    const jpeg=Buffer.from(await page.evaluate(t=>window.capture(t),tick),'base64');
    if(errors.length)throw Error(errors.join('\n'));
    const file=name+'.jpg';
    await writeFile(resolve(destination,file),jpeg);
    meta.frames.push({file,tick,sha256:createHash('sha256').update(jpeg).digest('hex')});
  }
  await writeFile(resolve(destination,'gallery.json'),JSON.stringify({...meta,...info},null,2)+'\n');
}finally{await browser.close();}
