// Run the interactive first-draw probe on an actual WebGL 2 context.
// The second run loses the context mid-draw and must never start case 2.
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {engines} from '../../scripts/support/engines.mjs';
import {buildDescent} from './offline.mjs';

const gpu=process.argv.includes('--gpu');
const html=buildDescent(undefined,gpu?{gpuOnly:true}:{webgl:true});
const browser=await chromium.launch({executablePath:engines().blink?.browser,headless:true,
  args:['--disable-dev-shm-usage',...gpu?['--enable-gpu']:['--use-angle=swiftshader','--enable-unsafe-swiftshader']]});
try{
  const page=await browser.newPage({offline:true,viewport:{width:960,height:506}});
  const path='http://127.0.0.1/nadir.html';
  const errors=[];
  page.setDefaultTimeout(90000);
  page.on('pageerror',error=>errors.push(error.message));
  page.on('console',message=>{if(message.type()==='error')errors.push(message.text());});
  await page.route(path,route=>route.fulfill({body:html,contentType:'text/html; charset=utf-8'}));
  await page.addInitScript(()=>{
    const proto=WebGL2RenderingContext.prototype,draw=proto.drawElements;
    window.draws=0;
    proto.drawElements=function(...args){
      const result=draw.apply(this,args);
      if(document.querySelector('#gpu-tour')){
        window.draws++;
        if(window.interrupt)this.getExtension('WEBGL_lose_context').loseContext();
      }
      return result;
    };
  });
  const start=page.locator('#probe-start'),panel=page.locator('#gpu-tour'),report=page.locator('#probe-report');
  await page.goto(path+'#diagnostic');
  async function run(interrupt){
    await start.waitFor();
    assert.equal(await page.evaluate(()=>window.draws),0);
    await page.evaluate(stop=>{window.interrupt=stop;},interrupt);
    await start.click();
    await page.waitForSelector('#gpu-tour:is([data-state=passed],[data-state=stopped])');
    const text=await report.textContent();
    console.log(text);
    assert.equal(await panel.getAttribute('data-state'),interrupt?'stopped':'passed');
    assert.equal(await page.evaluate(()=>window.draws),interrupt?1:5);
    assert.ok(await start.isDisabled());
    return text;
  }
  const passed=await run(false);
  assert.equal(new Set([...passed.matchAll(/✓ .* · [a-f0-9]{8} \/ ([a-f0-9]{8})/g)].map(m=>m[1])).size,5);
  assert.deepEqual(errors,[]);
  await page.reload();
  const stopped=await run(true);
  assert.match(stopped,/LITTORAL\+WIND_ONLY/);
  assert.doesNotMatch(stopped,/LAKE|✓/);
  await page.reload();
  await start.waitFor();
  assert.ok((await report.textContent()).includes(stopped));
  assert.equal(await page.evaluate(()=>window.draws),0);
}finally{await browser.close();}
