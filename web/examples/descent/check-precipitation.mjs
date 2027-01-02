// Exercise the packaged player without requiring a hardware GPU. This is
// an interaction check, not a frame-rate benchmark.
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {engines} from '../../scripts/support/engines.mjs';
import {buildDescent} from './offline.mjs';

const html=buildDescent(),errors=[];
const browser=await chromium.launch({executablePath:engines().blink?.browser,headless:true,
  args:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-dev-shm-usage']});
try {
  for(const [address,type] of [
    ['?heure=12&jour=80&meteo=96320#sentier','Pluie'],
    ['?heure=12.8&jour=355&meteo=1500#sol=-49,-20.5','Neige'],
    ['?heure=12&jour=80&meteo=96480#sentier','Pluie et grêle'],
    ['?meteo=not-a-number#sentier',null],
  ]){
    const page=await browser.newPage({offline:true,viewport:{width:720,height:405}});
    page.setDefaultTimeout(120000);
    page.on('pageerror',err=>errors.push(err.message));
    page.on('console',message=>{if(message.type()==='error')errors.push(message.text());});
    await page.route('http://127.0.0.1/nadir.html*',route=>route.fulfill({body:html,contentType:'text/html'}));
    await page.goto('http://127.0.0.1/nadir.html'+address);
    await page.waitForFunction(()=>document.querySelector('#status').hidden);
    await page.selectOption('#weather-rate','0');
    // A slow GPU can defer the frozen sample by several frames.
    await page.waitForSelector('#precipitation[data-frozen]',{state:'attached'});
    const present=()=>page.evaluate(()=>new Promise(resolve=>
      requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
    await present();
    const label=page.locator('#precipitation');
    assert.equal(await label.isVisible(),!!type);
    if(type){
      const value=await label.textContent();
      assert.ok(value.startsWith(type+' · ')&&value.endsWith(' mm/h'),value);
      const box=await label.boundingBox();
      assert.ok(box.x>=0&&box.x+box.width<=720&&box.y+box.height<=405);
      await present();
      assert.equal(await label.textContent(),value);
      await label.click();
      await present();
      assert.equal(await label.getAttribute('aria-pressed'),'true');
      assert.equal(await label.textContent(),type==='Pluie'?'Gouttes · 1 / 3 / 5 mm':
        type==='Pluie et grêle'?'Grêle · Fermer la loupe':'Agrégats · 3 / 6 / 9 mm');
      if(type==='Pluie et grêle'){
        const slider=page.locator('#hail-track input');
        await slider.press('End');
        await page.waitForFunction(()=>document.querySelector('#hail-track strong').textContent==='Fonte partielle');
        const end=await page.locator('#hail-track span').textContent();
        assert.match(end,/8,\d+ mm/);
        await slider.press('Home');
        await page.waitForFunction(()=>document.querySelector('#hail-track strong').textContent==='Neige roulée ↑');
        assert.match(await page.locator('#hail-track span').textContent(),/3,8 mm/);
        await page.locator('#hail-track button').click();
        await page.waitForFunction(()=>document.querySelector('#hail-track input').valueAsNumber>0);
      }
      await label.click();
      await present();
      assert.equal(await page.locator('#hail-track').isVisible(),false);
      assert.equal(await label.getAttribute('aria-pressed'),'false');
      assert.equal(await label.textContent(),value);
      console.log(address,value);
    }
    await page.close();
  }
  assert.deepEqual(errors,[]);
}finally{
  await browser.close();
}
