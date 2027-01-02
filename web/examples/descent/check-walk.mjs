// Exercise the bundled player, including the keyboard and two simultaneous
// touch pointers. Timing at this small viewport is not a benchmark.
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {engines} from '../../scripts/support/engines.mjs';
import {buildDescent} from './offline.mjs';

const html=buildDescent(),errors=[];
const browser=await chromium.launch({executablePath:engines().blink?.browser,headless:true,
  args:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-dev-shm-usage']});
try {
  for(const touch of [false,true]) {
    const viewport=touch?{width:390,height:844}:{width:512,height:288};
    const page=await browser.newPage({offline:true,viewport,deviceScaleFactor:1,hasTouch:touch});
    page.on('pageerror',err=>errors.push(err.message));
    page.on('console',message=>{if(message.type()==='error')errors.push(message.text());});
    await page.setContent(html);
    await page.waitForFunction(()=>document.querySelector('#status').hidden,null,{timeout:90000});
    const start=()=>page.waitForFunction(()=>document.body.classList.contains('landed') &&
      document.querySelector('#spawn').hidden && document.querySelector('#height').textContent==='1,7 m');
    const moved=()=>page.locator('#spawn').waitFor({state:'visible'});
    // Jump from orbit and keep the cycling button in reach as the other
    // ground controls appear. Each pose remains a normal walking camera.
    const views=page.locator('#views');
    const profile=page.locator('#observer'),person=page.locator('#person'),lake=page.locator('#lake');
    assert.equal(await profile.inputValue(),'human');
    const first=await views.getAttribute('title');
    for(let i=0;i<4;i++){
      assert.match(await views.getAttribute('title'),new RegExp((i+1)+'/4'));
      if(touch)await views.tap();
      else await views.click();
      if(i<2)await moved();
      else await start();
      assert.ok(await page.evaluate(()=>{
        const nav=document.querySelector('nav').getBoundingClientRect();
        const reachable=['observer','person','lake'].every(id=>{
          const button=document.getElementById(id);
          const box=button.getBoundingClientRect();
          return box.left>=0 && box.right<=innerWidth && box.height>=40 &&
            button.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2));
        });
        return nav.left>=document.querySelector('.brand').getBoundingClientRect().right && nav.right<=innerWidth && reachable;
      }));
      if(i===0){
        const altitude=await page.textContent('#height');
        for(const mode of ['eagle','plane','cat','human']){
          await profile.selectOption(mode);
          await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(resolve)));
          assert.equal(await profile.inputValue(),mode);
          assert.equal(await page.inputValue('#speed'),'1');
          assert.equal(await page.textContent('#height'),altitude);
          assert.equal(await page.isVisible('#spawn'),true);
        }
      }
    }
    assert.equal(await views.getAttribute('title'),first);
    await page.click('#orbit');
    await page.waitForFunction(()=>document.querySelector('#height').textContent.endsWith('km'));
    await page.click('#ground');
    await start();
    assert.equal(await page.isVisible('#stick'),touch);
    assert.equal(await page.getAttribute('#breeze','aria-pressed'),'true');
    await page.waitForFunction(()=>!document.querySelector('#rate').hidden);
    await page.click('#breeze');
    assert.equal(await page.getAttribute('#breeze','aria-pressed'),'false');
    if(touch) {
      const b=await page.locator('#stick').boundingBox();
      const x=b.x+b.width/2,y=b.y+b.height/2;
      const cdp=await page.context().newCDPSession(page);
      const event=(type,pts)=>cdp.send('Input.dispatchTouchEvent',{
        type,touchPoints:pts.map(([x,y],id)=>({x,y,id})),
      });
      await event('touchStart',[[x,y]]);
      await event('touchMove',[[x,y-26]]);
      await moved();
      await event('touchStart',[[x,y-26],[300,410]]);
      await event('touchMove',[[x,y-26],[236,460]]);
      await event('touchEnd',[]);
      assert.equal(await page.locator('#stick span').evaluate(e=>e.style.transform),'');
    }else{
      for(const key of ['z','w','a','q','s','d']){
        await page.keyboard.down(key);
        await moved();
        await page.keyboard.up(key);
        await page.click('#spawn');
        await start();
      }
      await page.keyboard.down('Shift');
      await page.keyboard.down('w');
      await moved();
      await page.evaluate(async()=>{
        for(let i=0;i<26;i++)await new Promise(r=>requestAnimationFrame(r));
      });
      await page.keyboard.up('w');
      await page.keyboard.up('Shift');
      await page.locator('#result').waitFor({state:'visible'});
      assert.match(await page.locator('#result').textContent(),/512 × 288 .*i\/s .*P95 .*ms/);
      await profile.selectOption('eagle');
      assert.equal(await page.isVisible('#result'),false);
      await profile.selectOption('human');
      await page.click('#orbit');
      await page.waitForFunction(()=>document.querySelector('#height').textContent.endsWith('km'));
      await page.click('#ground');
      await moved();
    }
    if(touch)await lake.tap();
    else await lake.click();
    assert.equal(await person.getAttribute('aria-pressed'),'true');
    assert.equal(await page.inputValue('#outfit'),'wetsuit');
    await page.selectOption('#outfit','hiking');
    if(!touch){
      await page.keyboard.press('b');
      await page.keyboard.press('b');
    }
    if(touch)await person.tap();
    else{
      // Enter at the shallows. Wait for state changes, not a long timed walk
      // that would overshoot the shore on a hardware renderer.
      const state=(name,value)=>page.waitForFunction(([key,expected])=>
        document.body.classList.contains(key)===expected,[name,value],{timeout:60000});
      await state('wet',false);
      await page.keyboard.down('Shift');
      await page.keyboard.down('w');
      await state('swimming',true);
      await page.keyboard.up('w');
      assert.equal(await page.isVisible('.swim'),true);
      // With the breeze disabled, floating alone must keep the clock running.
      await page.waitForFunction(()=>!document.querySelector('#rate').hidden);
      await page.keyboard.down('s');
      await state('wet',false);
      await page.keyboard.up('s');
      await page.keyboard.up('Shift');
      assert.equal(await page.isVisible('.swim'),false);
      await page.keyboard.press('v');
    }
    assert.equal(await person.getAttribute('aria-pressed'),'false');
    await lake.click();
    await page.click('#offshore');
    await page.waitForFunction(()=>document.body.classList.contains('swimming'));
    assert.equal(await page.inputValue('#outfit'),'hiking');
    await page.selectOption('#outfit','wetsuit');
    assert.equal(await page.isVisible('#dive'),true);
    // Both routes drive the same continuous thrust, including when
    // the swimmer is stationary and the wind animation is disabled.
    const sub=flag=>page.waitForFunction(value=>document.body.classList.contains('under')===value,flag,{timeout:60000});
    const pad=touch?await page.context().newCDPSession(page):null;
    const press=async(id,key)=>{
      if(!touch)return page.keyboard.down(key);
      const {x,y,width,height}=await page.locator(id).boundingBox();
      await pad.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:x+width/2,y:y+height/2}]});
    };
    const release=key=>touch?pad.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]}):page.keyboard.up(key);
    await press('#dive','c');
    await sub(true);
    await release('c');
    assert.equal(await page.textContent('.readings dt:first-child'),'Profondeur');
    if(touch)await person.tap();
    else await page.keyboard.press('v');
    assert.equal(await person.getAttribute('aria-pressed'),'false');
    await press('#rise','Space');
    await sub(false);
    await release('Space');
    assert.equal(await page.textContent('.readings dt:first-child'),'Hauteur sol');
    await page.click('#spawn');
    await start();
    // The wake view starts at the same live stroke as the crossing.
    // Orbiting and changing the view leave propulsion active. A manual
    // steering command cancels it and releasing the stick cannot restart it.
    await page.evaluate(()=>{location.hash='sillage';});
    const cruise=page.locator('#cruise'),overhead=page.locator('#overhead');
    const auto=async value=>page.waitForFunction(expected=>document.body.classList.contains('swimming') &&
      document.querySelector('#cruise').getAttribute('aria-pressed')===String(expected),value,{timeout:60000});
    await auto(true);
    assert.equal(await person.getAttribute('aria-pressed'),'true');
    assert.equal(await page.inputValue('#outfit'),'wetsuit');
    assert.equal(await page.getAttribute('#crossing','aria-pressed'),'false');
    await page.mouse.move(150,145);
    await page.mouse.down();
    await page.mouse.move(210,160);
    await page.mouse.up();
    await auto(true);
    if(touch){
      await person.tap();
      await overhead.tap();
      await auto(true);
      const box=await page.locator('#stick').boundingBox();
      await page.touchscreen.tap(box.x+.75*box.width,box.y+.5*box.height);
    }else{
      await page.keyboard.press('v');
      await page.keyboard.press('h');
      await auto(true);
      await page.keyboard.press('z');
    }
    assert.equal(await person.getAttribute('aria-pressed'),'true');
    await auto(false);
    for(const enabled of [true,false]){
      if(touch)await cruise.tap();
      else await page.keyboard.press('n');
      await auto(enabled);
    }
    assert.deepEqual(errors,[]);
    await page.close();
    console.log(touch?'Touch controls, immersion and perception passed':'Keyboard, pacing, perception, swimming, diving and return path passed');
  }
}finally{await browser.close();}
