// Check the actual module graph and the standalone build, including the rendered pixels.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright-core';
import {engines} from './support/engines.mjs';
import {buildStudio} from '../examples/fire-studio/offline.mjs';
import {FUELS} from '../presentation/combustion.js';

const server=createServer(async (req,res)=>{
  const path=new URL(req.url,'http://127.0.0.1').pathname;
  if(!/^\/(?:examples\/fire-studio|src|presentation|node_modules\/three\/build)\/[\w.-]+\.(?:html|m?js)$/.test(path)){
    res.writeHead(404).end();return;
  }
  try{
    const body=await readFile(new URL('..'+path,import.meta.url));
    res.writeHead(200,{'Content-Type':path.endsWith('.html')?'text/html':'text/javascript'}).end(body);
  }catch{res.writeHead(404).end();}
});

const browser=await chromium.launch({executablePath:engines().blink?.browser,headless:true,
  args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const errors=[];
async function open(width){
  const page=await browser.newPage({viewport:{width,height:810},reducedMotion:'reduce'});
  page.on('pageerror',error=>errors.push(error.message));
  page.on('console',message=>{if(message.type()==='error')errors.push(message.text());});
  return page;
}
try{
  await new Promise((ok,fail)=>server.once('error',fail).listen(0,'127.0.0.1',ok));
  const live=await open(960);
  await live.goto('http://127.0.0.1:'+server.address().port+'/examples/fire-studio/index.html');
  assert.equal(await live.locator('#available').innerText(),'12,28 MJ');
  assert.equal(await live.locator('#power').innerText(),'15,35 kW');
  assert.equal(await live.locator('#fallback').isVisible(),false);
  // The reusable renderer is detachable. Verify the whole cycle before
  // exercising the standalone user interface.
  await live.evaluate(async ()=>{
    const {createFireView}=await import('/presentation/fire.js');
    const {createFire}=await import('/presentation/combustion.js');
    const THREE=await import('/node_modules/three/build/three.module.js');
    const renderer=new THREE.WebGLRenderer({alpha:true}), gl=renderer.getContext();
    const size=128;
    renderer.setSize(size,size,false);
    const camera=new THREE.PerspectiveCamera(40,1,.1,30);
    camera.position.set(0,1.5,6);
    const scene=new THREE.Scene(), view=createFireView({steps:24});
    function checkDisposal(view){
      const [volume,sparks]=view.object.children;
      const {field,plume}=volume.material.uniforms;
      const assets=[volume.geometry,volume.material,field.value,plume.value,sparks.geometry,sparks.material];
      const counts=assets.map(()=>0);
      assets.forEach((asset,i)=>asset.addEventListener('dispose',()=>counts[i]++));
      view.dispose();view.dispose();
      if(scene.children.length||counts.some(n=>n!==1))throw new Error('Fire view lifetime');
    }
    scene.add(view.object);
    const fire=createFire({fuel:'wood',massKg:1});
    fire.ignite();
    const {powerW}=fire.step({dt:.25,feedKgS:.001,airKgS:.012});
    const stock=fire.remainingKg;
    const render=powerW=>view.update({fuel:'wood',time:2,powerW});
    if(render(0)!==0||view.object.visible||!(render(powerW/2)<render(powerW)))throw new Error('Bad intensity');
    const gas=view.object.children[0].material.uniforms.plume.value;
    const initial=gas.version, centre=view.lightPosition.clone();
    render(powerW);
    if(!initial||gas.version!==initial||!view.lightPosition.equals(centre))throw new Error('Paused plume changed');
    view.update({fuel:'wood',time:2.25,powerW});
    if(gas.version!==initial+1||view.lightPosition.equals(centre))throw new Error('Stationary plume or light');
    view.update({fuel:'methane',time:2.75,powerW:3000});
    if(gas.version!==initial+1)throw new Error('Unused plume updated');
    render(powerW);
    if(!view.lightPosition.equals(centre))throw new Error('Rewind changed illumination');
    renderer.render(scene,camera);
    checkDisposal(view);
    if(stock!==fire.remainingKg)throw new Error('Rendering consumed fuel');

    // Draw the obstacle and fire into different targets. Only the sampled
    // depth texture can occlude the volume and the sparks in this setup.
    const depthTexture=new THREE.DepthTexture(size,size);
    const base=new THREE.WebGLRenderTarget(size,size,{depthTexture});
    const light=new THREE.WebGLRenderTarget(size,size,{type:THREE.HalfFloatType,depthBuffer:false});
    const wall=new THREE.Mesh(new THREE.PlaneGeometry(12,12),new THREE.MeshBasicMaterial());
    const layered=createFireView({steps:40,depthTexture});
    layered.update({fuel:'wood',time:1.75,powerW:16000});
    scene.add(layered.object);
    let depthDisposed=false;
    depthTexture.addEventListener('dispose',()=>depthDisposed=true);
    renderer.setClearColor(0,0);
    function sample(z,x=0){
      wall.position.set(x,1.5,z);
      renderer.setRenderTarget(base);
      renderer.render(wall,camera);
      renderer.setRenderTarget(light);
      renderer.render(scene,camera);
      const pixels=new Float32Array(size*size*4);
      gl.readPixels(0,0,size,size,gl.RGBA,gl.FLOAT,pixels);
      if(gl.getError()!==gl.NO_ERROR||pixels.some(v=>!Number.isFinite(v)||v<0))throw new Error('Invalid fire pixels');
      let lightSum=0, peak=0, opacity=0, translucent=false;
      for(let i=0;i<pixels.length;i+=4){
        const r=pixels[i], g=pixels[i+1], b=pixels[i+2], a=pixels[i+3];
        lightSum+=r+g+b;
        peak=Math.max(peak,r,g,b);
        opacity=Math.max(opacity,a);
        if(a>0&&a<1)translucent=true;
        // Moving the wall six units right leaves the left half unobstructed.
        if(x===6&&(i/4)%size>=size/2&&(r||g||b||a))throw new Error('Fire behind a partial obstacle');
      }
      return {lightSum,peak,opacity,translucent};
    }
    const [volume,sparks]=layered.object.children;
    for(const part of [volume,sparks]){
      volume.visible=part===volume;
      sparks.visible=part===sparks;
      const rear=sample(-2), front=sample(2), half=sample(2,6);
      if(front.lightSum||front.opacity||!half.lightSum||half.lightSum>=rear.lightSum)throw new Error(part.type+' failed depth occlusion');
      if(part===volume){
        if(rear.peak<=1||rear.opacity>1||!rear.translucent)throw new Error('Expected HDR emission and fractional extinction');
        const through=sample(0);
        if(!(through.lightSum>0&&through.lightSum<rear.lightSum))throw new Error('Expected a truncated ray');
      }else if(rear.opacity)throw new Error('Sparks altered extinction');
    }
    renderer.setRenderTarget(null);
    checkDisposal(layered);
    if(depthDisposed)throw new Error('Fire disposed an external depth texture');
    wall.geometry.dispose();wall.material.dispose();base.dispose();light.dispose();
    const {memory,programs}=renderer.info;
    if(memory.textures||memory.geometries||programs.length)throw new Error('Fire resources still allocated');
    renderer.dispose();
  });
  await live.click('#info');
  assert.equal(await live.locator('tbody tr').count(),6);
  await live.keyboard.press('Escape');
  await live.close();

  const page=await open(390);
  await page.context().setOffline(true);
  await page.setContent(buildStudio());
  await page.waitForSelector('#heading:not(:empty)');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
  const canvas=page.locator('canvas');
  const screenshot=()=>canvas.screenshot({animations:'disabled'});
  const set=async (name,n)=>page.locator('#'+name).evaluate((el,n)=>{
    el.value=n;el.dispatchEvent(new Event('input',{bubbles:true}));
  },n);
  for(const name of FUELS){
    await page.click('[data-fuel="'+name+'"]');
    assert.equal(await page.locator('#moisture').isDisabled(),!['wood','charcoal'].includes(name));
    if(name==='wax')assert.equal(await page.locator('#power').innerText(),'60,2 W');
    if(name==='methane')assert.equal(await page.locator('#power').innerText(),'3,00 kW');
    const flame=await screenshot();
    await page.click('#toggle');
    assert.equal(await page.locator('#power').innerText(),'0,0 W');
    const off=await screenshot();
    assert.ok(!flame.equals(off)&&off.length>5000,name+' switches off');
  }
  await page.click('[data-fuel="wood"]');
  await set('air',0);
  assert.equal(await page.locator('#toggle').isDisabled(),true);
  await set('air',2);
  assert.equal(await page.locator('#power').innerText(),'0,0 W');
  await page.click('#toggle');
  await page.click('#pause');
  await page.waitForFunction(()=>document.querySelector('#state').textContent==='Air limité');
  await page.waitForFunction(()=>document.querySelector('time').textContent!=='00:00,0');
  await page.click('#pause');
  assert.ok(parseFloat(await page.locator('#power').innerText())<7);
  const [download]=await Promise.all([page.waitForEvent('download'),page.click('#export')]);
  const [keys,values]=(await readFile(await download.path(),'utf8')).trim().split('\r\n').map(row=>row.split(';'));
  const n=key=>Number(values[keys.indexOf(key)].replace(',','.'));
  assert.ok(n('burnedKg')>0&&n('netJ')>0&&n('dryingJ')>0);
  assert.ok(Math.abs(n('co2Kg')+n('waterKg')-n('burnedKg')-n('evaporatedKg')-n('oxygenKg'))<1e-10);
  await page.click('#reset');
  assert.equal(await page.locator('time').innerText(),'00:00,0');
  assert.deepEqual(errors,[]);
  console.log('Fire studio OK: '+browser.version()+', HDR, depth occlusion, disposal, six WebGL sources, offline, starvation, relight, pause, CSV and reset.');
}finally{
  await browser.close();server.close();
}
