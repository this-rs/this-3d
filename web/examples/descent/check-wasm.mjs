// From the repo root, after bash wasm/build.sh --planet:
// node web/examples/descent/check-wasm.mjs
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {engines} from '../../scripts/support/engines.mjs';
import {buildDescent} from './offline.mjs';

const html=buildDescent(undefined,{webgl:true});
const browser=await chromium.launch({executablePath:engines().blink?.browser,headless:true,
  args:['--disable-webgl','--disable-dev-shm-usage']});
try{
  const page=await browser.newPage({viewport:{width:720,height:405}});
  const failures=[],frames=[];
  page.on('pageerror',error=>failures.push(error.message));
  let released=0;
  // Intercept all HTTP requests. No service is running for this test.
  await page.route('http://nadir.test/**',async route=>{
    const req=route.request();
    if(req.isNavigationRequest())return route.fulfill({contentType:'text/html; charset=utf-8',body:html});
    if(!req.url().endsWith('/nadir-frame'))return route.abort();
    if(req.postDataJSON().release){
      released++;
      return route.fulfill({status:204});
    }
    frames.push(req.postData());
    return frames.length===1?route.fulfill({status:503}):route.abort();
  });
  const url='http://nadir.test/';
  const local=async view=>{
    await page.locator('#free-flight[data-view="'+view+'"] canvas[data-terrain="rust-wasm"]').waitFor();
    assert.equal(await page.locator('.ff-mode summary').textContent(),'Local · relief Rust/WASM');
    assert.equal(await page.locator('#ff-busy').isVisible(),false);
  };
  await page.goto(url+'#sol=0,0');
  await page.getByText(/Relais occupé/).waitFor();
  await page.locator('#ff-busy button').filter({hasText:'Vue simplifiée (Canvas)'}).click();
  assert.equal(frames.length,2);
  assert.equal(frames[0],frames[1]);
  await local('ground');
  assert.equal(released,1);
  const coords=await page.locator('#ff-coords').textContent();
  await page.keyboard.press('z',{delay:650});
  await page.waitForFunction(old=>document.querySelector('#ff-coords').textContent!==old,coords);
  await page.click('#ff-orbit');
  await local('flight');
  console.log('503 retry, lost connection, local landing, walk and ascent OK');
  await page.goto(url+'?rendu=local#monde');
  await page.getByText('Utiliser WebGL 2 à distance').waitFor();
  assert.equal(await page.locator('#free-flight').count(),0);
  await page.getByRole('button',{name:'Vue simplifiée (Canvas)'}).click();
  await local('flight');
  const before=await page.locator('#ff-coords').textContent();
  await page.mouse.move(360,200);
  await page.mouse.down();
  await page.mouse.move(420,215,{steps:6});
  await page.mouse.up();
  await page.waitForFunction(old=>document.querySelector('#ff-coords').textContent!==old,before);
  await page.click('#ff-ground');
  await local('ground');
  assert.equal(frames.length,2);
  assert.deepEqual(failures,[]);
  console.log('Direct Rust/WASM, orbit drag, new destination and landing without a relay OK');
}finally{
  await browser.close();
}
