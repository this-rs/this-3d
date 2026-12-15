import {deepEqual,equal,notDeepEqual} from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';

const root=fileURLToPath(new URL('../',import.meta.url));
const origin='http://cinematic.test';
const files=/^\/(?:examples\/cinematic\/(?:index\.html|player\.js|sequence\.json)|examples\/cinematic-sequencer\/(?:index\.html|opening\.js)|presentation\/cinematic\.js|src\/[\w.-]+\.js|node_modules\/three\/(?:build\/[\w.-]+|examples\/jsm\/(?:[\w-]+\/)*[\w.-]+)\.js)$/;
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true,
  args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
try {
  for(const viewport of [{width:960,height:700},{width:390,height:780}]){
    const page=await browser.newPage({viewport});
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',route=>{
      const u=new URL(route.request().url());
      if(u.origin!==origin||!files.test(u.pathname)){errors.push(u.href);return route.abort();}
      return route.fulfill({path:resolve(root,'.'+u.pathname),
        contentType:u.pathname.endsWith('.html')?'text/html':u.pathname.endsWith('.json')?'application/json':'text/javascript'});
    });
    await page.goto(origin+'/examples/cinematic/index.html');
    await page.waitForFunction(()=>document.querySelector('#shot').value==='Establishing');
    const seek=page.locator('#seek'),stage=page.locator('.stage');
    const go=t=>seek.evaluate((el,t)=>{el.value=t;el.dispatchEvent(new Event('input',{bubbles:true}));},t);
    const first=await stage.screenshot();
    await go(144);
    equal(await page.locator('#shot').textContent(),'Beacon');
    equal(await page.locator('.matte').evaluate(el=>el.style.opacity),'1');
    await go(210);
    notDeepEqual(await stage.screenshot(),first);
    await go(0);
    deepEqual(await stage.screenshot(),first);
    await page.getByRole('button',{name:'Play',exact:true}).click();
    await page.waitForFunction(()=>+document.querySelector('#seek').value>4);
    await page.getByRole('button',{name:'Pause'}).click();
    const paused=await seek.inputValue();
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    equal(await seek.inputValue(),paused);
    await page.getByRole('button',{name:'Replay'}).click();
    await page.getByRole('button',{name:'Pause'}).click();
    await page.goto(origin+'/examples/cinematic-sequencer/index.html');
    const status=page.locator('#status');
    await page.waitForFunction(()=>document.querySelector('#status').dataset.ready==='true');
    const original=await stage.screenshot();
    await page.getByRole('button',{name:'Play',exact:true}).click();
    await page.waitForFunction(()=>+document.querySelector('#status').dataset.time>.05);
    await page.getByRole('button',{name:'Pause',exact:true}).click();
    await go(6.5);
    notDeepEqual(await stage.screenshot(),original);
    await page.getByRole('button',{name:'Skip',exact:true}).click();
    equal(await status.getAttribute('data-end'),'skipped');
    equal((await status.getAttribute('data-events')).split(' ').at(-1),'gameplay.resume');
    await page.getByRole('button',{name:'Back to game'}).click();
    deepEqual(await stage.screenshot(),original);
    deepEqual(errors,[]);
    await page.close();
  }
  console.log(browser.version(), 'Both cinematic WebGL demos: seek, playback, cuts, skip events and exact camera/scene restoration in desktop and mobile layouts.');
} finally {await browser.close();}
