// Exercise the bundled scene with actual WebGL pixels and no network.
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import finish from '../examples/rainy-street/finish.frag.js';
import {buildStreet} from '../examples/rainy-street/offline.mjs';

// A short black VP8 clip supplies a real, seekable HTML video clock without
// network access or requiring an H.264 decoder. Recreate it with
// ffmpeg -f lavfi -i color=black:s=16x16:r=2:d=8.5 -c:v libvpx -keyint_min 1 -g 1 -an -bitexact rainy-clock.webm
async function hostedSwitch(browser,dual){
  const hosted=await browser.newPage({viewport:{width:390,height:844},reducedMotion:'reduce',offline:true});
  hosted.setDefaultTimeout(90_000);
  const errors=[];
  hosted.on('pageerror',e=>errors.push(e.message));
  const html=buildStreet({gallery:true,dual});
  const clip=readFileSync(new URL('../test/fixtures/rainy-clock.webm',import.meta.url));
  await hosted.route('https://rain.test/**',route=>{
    const file=new URL(route.request().url()).pathname;
    if(file==='/')return route.fulfill({contentType:'text/html; charset=utf-8',body:html});
    if(file.endsWith('.mp4')){
      const start=Number(route.request().headers().range?.match(/^bytes=(\d+)-/)?.[1]??0);
      return route.fulfill({contentType:'video/webm',body:clip.subarray(start),status:206,
        headers:{'Accept-Ranges':'bytes','Content-Range':`bytes ${start}-${clip.length-1}/${clip.length}`}});
    }
    if(file.endsWith('.jpg'))return route.fulfill({contentType:'image/jpeg',
      body:readFileSync(new URL('../examples/rainy-street/habitacle.jpg',import.meta.url))});
    return route.abort();
  });
  await hosted.goto('https://rain.test/');
  await hosted.waitForFunction(()=>[...document.querySelectorAll('video')].every(v=>v.duration===8.5));
  const snapshot=()=>hosted.locator('canvas').screenshot();
  const clock=async id=>{
    await hosted.waitForFunction(id=>{
      const v=document.querySelector(id);
      return !v.hidden&&!v.seeking&&v.paused&&v.currentTime===2.5;
    },id);
  };
  await hosted.locator('#movie').evaluate(video=>{video.currentTime=2.5});
  await clock('#movie');
  await hosted.click('#live');
  await hosted.waitForSelector('#controls');
  assert.equal(await hosted.inputValue('#seek'),'2.5');
  const canonical=await snapshot();
  // Start the blade early and seek forward to exactly the same instant.
  // Stop playback in this event turn, before a variable animation frame.
  await hosted.locator('#seek').fill('0.5');
  await hosted.evaluate(()=>{
    document.querySelector('#wipe').click();
    const seek=document.querySelector('#seek');
    seek.value='2.5';
    seek.dispatchEvent(new Event('input'));
  });
  assert.equal(await hosted.inputValue('#focus'),'640');
  assert(!(await snapshot()).equals(canonical),'manual wipe had no effect');
  await hosted.click('#back');
  await clock('#movie');
  await hosted.click('#live');
  assert.equal(await hosted.inputValue('#focus'),'145','manual sweep outlived the video');
  assert((await snapshot()).equals(canonical),'the glass cache retained a manual wipe');
  // A single-video gallery can only return to the driver. A dual gallery
  // follows the chosen angle and allows changing it before re-entering 3D.
  await hosted.locator('#focus').fill('650');
  await hosted.click('#glass');
  await hosted.click('#curb');
  await hosted.locator('#pan').fill('30');
  await hosted.click('#back');
  if(dual){
    await clock('#curbMovie');
    await hosted.click('#angle');
  }
  await clock('#movie');
  await hosted.click('#live');
  assert.equal(await hosted.inputValue('#pan'),'0');
  assert(await hosted.isChecked('#auto')&&await hosted.isChecked('#glass'));
  assert((await snapshot()).equals(canonical),'camera settings outlived the video');
  assert.deepEqual(errors,[]);
  await hosted.close();
}

const browser=await chromium.launch({
  executablePath:process.env.CHROME_PATH,headless:true,
  args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']
});
try {
  // The standalone HTML remains readable without JS and without float targets.
  const staticHtml=buildStreet({stills:true});
  for(const javaScriptEnabled of [false,true]){
    const limited=await browser.newPage({viewport:{width:320,height:680},javaScriptEnabled,offline:true});
    const requests=[];
    limited.on('request',req=>{if(/^https?:/.test(req.url()))requests.push(req.url())});
    if(javaScriptEnabled)await limited.evaluate(()=>{HTMLCanvasElement.prototype.getContext=()=>null});
    await limited.setContent(staticHtml);
    const photos=limited.locator('#stills img');
    async function checkPhotos(){
      assert.equal(await photos.count(),2);
      for(const img of await photos.all()){
        assert(await img.isVisible());
        assert.deepEqual(await img.evaluate(i=>[i.naturalWidth,i.naturalHeight]),[1280,720]);
      }
      assert.equal(await limited.evaluate(()=>document.documentElement.scrollWidth),320);
    }
    await checkPhotos();
    if(javaScriptEnabled){
      await limited.click('#live');
      await limited.waitForSelector('#info');
      assert(await limited.isHidden('canvas'));
      await checkPhotos();
      await photos.last().click();
      await limited.locator('#detail img').evaluate(i=>i.decode());
      assert.equal(await limited.getAttribute('#save','download'),'trottoir.jpg');
      await limited.click('#zoom');
      assert.equal(await limited.locator('#detail img').evaluate(i=>i.width),1280);
      await limited.click('#close');
    }
    assert.deepEqual(requests,[]);
    await limited.close();
  }
  const page=await browser.newPage({viewport:{width:390,height:844},reducedMotion:'reduce',offline:true});
  const errors=[];
  page.on('console',message=>{if(message.type()==='error')errors.push(message.text())});
  page.on('pageerror',error=>errors.push(error.message));
  page.on('request',req=>{if(/^https?:/.test(req.url()))errors.push(req.url())});
  page.setDefaultTimeout(90_000);
  // Feed the actual camera pass a uniform field. Every fragment sees the
  // same point on the film, so varying pixel coordinates or time must not
  // introduce speckle. Include HDR inputs beyond the display white point.
  const response=await page.evaluate(fragment=>{
    const canvas=document.createElement('canvas');
    canvas.width=canvas.height=16;
    const gl=canvas.getContext('webgl2');
    const program=gl.createProgram();
    function attach(type,source){
      const shader=gl.createShader(type);
      gl.shaderSource(shader,'#version 300 es\nprecision highp float;\n'+source);
      gl.compileShader(shader);
      if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(shader));
      gl.attachShader(program,shader);
    }
    attach(gl.VERTEX_SHADER,`out vec2 v;
      void main(){
        v=vec2(.5);
        gl_Position=vec4(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.,0.,1.);
      }`);
    attach(gl.FRAGMENT_SHADER,`out vec4 color;
#define varying in
#define gl_FragColor color
#define texture2D texture
`+fragment);
    gl.linkProgram(program);
    if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program));
    gl.useProgram(program);
    const set=(name,x)=>gl.uniform1f(gl.getUniformLocation(program,name),x);
    set('outside',1);set('exposure',1);set('focus',6);
    gl.uniform2f(gl.getUniformLocation(program,'clipPlanes'),.06,145);
    gl.bindTexture(gl.TEXTURE_2D,gl.createTexture());
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);
    const pixels=new Uint8Array(16*16*4);
    return [0,.003,.018,.18,1,4,16].map(x=>{
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA32F,1,1,0,gl.RGBA,gl.FLOAT,new Float32Array([x,x,x,1]));
      let sample;
      for(const t of [0,.127,.641]){
        set('time',t);
        gl.drawArrays(gl.TRIANGLES,0,3);
        gl.readPixels(0,0,16,16,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
        sample??=pixels.slice(0,4);
        if(!pixels.every((value,i)=>value===sample[i%4]))throw Error('Unstable uniform field at '+x);
      }
      return Math.max(...sample.slice(0,3));
    });
  },finish);
  assert(response[0]<10 && response.at(-1)>240);
  assert(response.every((x,i)=>!i||x>response[i-1]),'lost shadow or highlight separation: '+response);
  await page.setContent(buildStreet(),{timeout:120_000});
  await page.waitForSelector('#controls');
  assert.equal(await page.innerText('#play'),'Lecture');
  for(const [width,height] of [[320,680],[844,390],[740,900],[1440,890],[390,844]]){
    await page.setViewportSize({width,height});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
  }
  const snap=()=>page.locator('canvas').screenshot();
  const seek=seconds=>page.locator('#seek').fill(seconds);
  await seek('1.34');
  const first=await snap();
  await page.locator('#focus').fill('650');
  assert(!await page.isChecked('#auto'));
  assert(!(await snap()).equals(first),'manual focus has no visible effect');
  await page.click('#auto');
  assert((await snap()).equals(first),'automatic focus did not restore the shot');
  await page.click('#curb');
  assert(!(await snap()).equals(first),'both cameras look identical');
  assert(await page.isHidden('#wipe') && await page.isHidden('#depth'));
  await page.click('#curb');
  assert((await snap()).equals(first),'camera switch changed the scene');
  await page.click('#glass');
  assert(!(await snap()).equals(first),'missing windshield water');
  await page.click('#glass');
  await seek('4.70');
  assert.equal(await page.inputValue('#focus'),'640');
  const paused=await snap();
  await page.click('#photo');
  await page.waitForSelector('#save');
  const image=page.locator('#detail img');
  await image.evaluate(img=>img.decode());
  assert.deepEqual(await image.evaluate(i=>[i.naturalWidth,i.naturalHeight]),[1920,1080]);
  assert.equal(await page.getAttribute('#save','download'),'habitacle-4.70.jpg');
  await page.click('#zoom');
  assert.equal(await image.evaluate(i=>i.width),1920);
  await page.click('#close');
  assert((await snap()).equals(paused),'photo export altered the paused shot');
  await seek('1.34');
  assert((await snap()).equals(first),'replaying a frame changed the image');
  await page.click('#back');
  assert(await page.isVisible('#stills') && await page.isHidden('canvas'));
  await page.click('#live');
  assert((await snap()).equals(first),'return from photos changed the selected frame');
  assert.deepEqual(errors,[]);
  await page.close();
  for(const dual of [false,true])await hostedSwitch(browser,dual);
  console.log('Rainy street passed offline playback, camera, focus, photo, replay and hosted video checks.');
} finally {await browser.close()}
