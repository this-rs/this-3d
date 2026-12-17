// Orthographic camera in the real WebGL shader: two equal spheres at different
// depths cover the same pixels, where the scene contract puts them, and the
// WebAssembly CPU tracer draws the same silhouettes.
import {build} from 'esbuild';
import {chromium} from 'playwright-core';
import {strict as assert} from 'node:assert';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {createOpticsRenderer} from '../src/optics.js';

const [w,h]=[240,160];
const scene=camera=>({version:'2',camera,lights:[{kind:'ambient',intensity:1}],
  materials:[{id:'red',baseColor:'#000',emissive:'#ff0000',emissiveIntensity:4},{id:'green',baseColor:'#000',emissive:'#00ff00',emissiveIntensity:4}],
  nodes:[{id:'a',position:[-1.5,0,4],primitive:{kind:'sphere',radius:.5},material:'red'},
    {id:'b',position:[1.5,0,-6],primitive:{kind:'sphere',radius:.5},material:'green'}]});
// 3:2 frustum off its centre, in a 3:2 viewport: 40 pixels per metre after the shift.
const ortho=scene({kind:'orthographic',position:[1,0,10],target:[1,0,0],left:-4,right:2,bottom:-2,top:2,far:50});
const perspective=scene({position:[0,0,10],target:[0,0,0],fov:30,far:50});

const {outputFiles}=await build({stdin:{resolveDir:fileURLToPath(new URL('..',import.meta.url)),contents:`
import {mountGpuOptics} from './src/optics-gpu.js';
window.draw=(doc,w,h)=>{
 const gpu=mountGpuOptics(document.createElement('canvas'));
 try{gpu.render(doc,w,h);return Array.from(gpu.readPixels());}finally{gpu.dispose();}
};`},write:false,bundle:true,platform:'browser',format:'iife'});

// Count and centroid of the pixels where one channel dominates. Rows may come
// bottom-up from WebGL: the scene is symmetric in Y, so the centroid is not affected.
const blob=(rgba,channel)=>{
  let x=0,y=0,n=0;
  for(let i=0;i<w*h;i++)if(rgba[i*4+channel]>128&&rgba[i*4+(1-channel)]<64){x+=i%w+.5;y+=Math.floor(i/w)+.5;n++;}
  return {x:x/n,y:y/n,n};
};
const cpu=await createOpticsRenderer(readFileSync(new URL('../build/optics.wasm',import.meta.url)));
const b=await chromium.launch({...(process.env.CHROME_PATH ? {executablePath:process.env.CHROME_PATH} : {}),headless:true,args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
try {
  const p=await b.newPage();
  await p.addScriptTag({content:outputFiles[0].text});
  const gpu=await p.evaluate(([doc,w,h])=>window.draw(doc,w,h),[ortho,w,h]);
  const [red,green]=[blob(gpu,0),blob(gpu,1)];
  assert.equal(red.n,green.n,'equal spheres at different depths cover the same pixels');
  assert.ok(red.n>1200&&red.n<1300,String(red.n));
  for(const [got,want] of [[red.x,60],[green.x,180],[red.y,80],[green.y,80]])assert.ok(Math.abs(got-want)<.01,`${got} vs ${want}`);
  const traced=cpu.render(ortho,w,h);
  const [cr,cg]=[blob(traced,0),blob(traced,1)];
  assert.deepEqual([cr.n,cg.n,cr.x,cg.x],[red.n,green.n,red.x,green.x],'CPU and WebGL silhouettes');
  // Control: the unchanged perspective path still shrinks the far sphere.
  const far=await p.evaluate(([doc,w,h])=>window.draw(doc,w,h),[perspective,w,h]);
  assert.ok(blob(far,0).n>2*blob(far,1).n);
  console.log(b.version(),{orthographic:[red,green],perspective:[blob(far,0).n,blob(far,1).n]});
}finally{await b.close();cpu.dispose();}
