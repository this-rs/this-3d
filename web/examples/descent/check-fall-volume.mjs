// Sweep an opaque black plane through the precipitation. Against the
// identical black clear colour only particles in front can contribute.
import {buildSync} from 'esbuild';
import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
import {engines} from '../../scripts/support/engines.mjs';

const code=buildSync({stdin:{resolveDir:import.meta.dirname,contents:`
  import * as T from 'three';
  import {createSnowfall} from './snowfall.js';
  const w=640,h=360,renderer=new T.WebGLRenderer();
  renderer.setSize(w,h,false);
  const scene=new T.Scene(),camera=new T.PerspectiveCamera(60,w/h,.05,500);
  const gl=renderer.getContext(),image=new Uint8Array(4*w*h);
  const fall=createSnowfall({seed:63});
  const wall=new T.Mesh(new T.PlaneGeometry(800,800),new T.MeshBasicMaterial({color:0}));
  scene.add(wall,fall.mesh);
  function frame(z,rate,ice,t){
    wall.position.z=-z;
    fall.update(t,rate,.5*h*camera.projectionMatrix.elements[5],
      {rain:ice?0:rate,snow:ice?rate:0,east:1,south:1});
    renderer.render(scene,camera);
    gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,image);
    let sum=0,pixels=0;
    for(let i=1;i<image.length;i+=4){
      sum+=image[i];
      if(image[i]>3)pixels++;
    }
    const {calls,points}=renderer.info.render;
    return {sum,pixels,calls,points};
  }
  window.results=[false,true].map(ice=>{
    const dry=frame(200,0,ice,0);
    const trace=frame(3,.05,ice,0);
    const layers=[.1,3,15,50,200].map(z=>frame(z,16,ice,0));
    const still=image.slice();
    frame(200,16,ice,.25);
    const changed=image.reduce((n,x,i)=>n+(Math.abs(x-still[i])>4),0);
    return {ice,dry,trace,layers,changed};
  });
  window.glError=gl.getError();
  fall.dispose();wall.geometry.dispose();wall.material.dispose();renderer.dispose();
`},write:false,bundle:true,platform:'browser',format:'iife'}).outputFiles[0].text;

const browser=await chromium.launch({executablePath:engines().blink?.browser,headless:true,
  args:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-dev-shm-usage']});
try {
  const page=await browser.newPage({offline:true});
  const errors=[];
  page.on('pageerror',err=>errors.push(err.message));
  page.on('console',message=>{if(message.type()==='error')errors.push(message.text());});
  await page.addScriptTag({content:code});
  const {results,glError}=await page.evaluate(()=>({results:window.results,glError:window.glError}));
  assert.deepEqual(errors,[]);
  assert.equal(glError,0);
  console.log(JSON.stringify(results));
  for(const {ice,dry,trace,layers,changed} of results){
    const type=ice?'snow':'rain';
    assert.equal(dry.pixels,0);
    assert.equal(dry.calls,1);
    assert.equal(layers[0].pixels,0,type+' crossed opaque screen');
    assert.ok(layers[1].sum>trace.sum*3,type+' insensitive to flux');
    for(let i=1;i<layers.length;i++){
      const layer=layers[i];
      assert.equal(layer.calls,2);
      assert.ok(layer.points<=41000);
      assert.ok(layer.pixels>layers[i-1].pixels+30,type+' missing in band '+i);
    }
    assert.ok(changed>1000,type+' frozen');
  }
}finally{await browser.close();}
