// Exercise the bundled scene with actual WebGL pixels and no network.
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {buildStreet} from '../examples/rainy-street/offline.mjs';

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
  console.log('Rainy street passed offline playback, camera, focus, photo and replay checks.');
} finally {await browser.close()}
