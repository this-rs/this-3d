import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {cpSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';

const root=fileURLToPath(new URL('../',import.meta.url));
const staging=mkdtempSync(join(tmpdir(),'this-3d-interface-'));
const paths=/^\/(?:index\.html|dashboard\.mjs|node_modules\/(?:@this-rs\/3d\/web\/src\/[a-z\d-]+\.js|three\/build\/three\.(?:module|core)\.js))$/;
function npm(args,cwd){
  const done=spawnSync('npm',args,{cwd,encoding:'utf8',timeout:120_000});
  if(done.error||done.status!==0)throw new Error('npm '+args[0]+': '+done.stderr,{cause:done.error});
  return done.stdout;
}
let server;
try{
  const [packed]=JSON.parse(npm(['pack','--ignore-scripts','--json','--pack-destination',staging],root));
  cpSync(join(root,'scripts/fixtures/interface-dashboard'),staging,{recursive:true});
  writeFileSync(join(staging,'package.json'),JSON.stringify({name:'synthetic-interface-consumer',private:true,type:'module'}));
  npm(['install','--ignore-scripts','--no-audit','--no-fund','--save-exact',
    join(staging,packed.filename),'three@0.183.2','playwright-core@1.66.0'],staging);
  const {chromium}=await import(pathToFileURL(join(staging,'node_modules/playwright-core/index.mjs')));
  server=createServer((req,res)=>{
    const path=new URL(req.url,'http://127.0.0.1').pathname;
    try{
      if(req.method!=='GET'||!paths.test(path))throw new Error('not served');
      const data=readFileSync(join(staging,path));
      res.writeHead(200,{'Content-Type':path.endsWith('.html')?'text/html':'text/javascript'});
      res.end(data);
    }catch{res.writeHead(404).end();}
  });
  await new Promise((ok,fail)=>server.once('error',fail).listen(0,'127.0.0.1',ok));
  const origin='http://127.0.0.1:'+server.address().port;
  const launch=flags=>chromium.launch({
    ...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{}),
    args:['--no-proxy-server','--use-angle=swiftshader','--enable-unsafe-swiftshader',...flags],
  });
  async function check(disabled){
    const browser=await launch(disabled?['--disable-webgl']:[]);
    try {
      const narrow=320;
      const page=await browser.newPage({viewport:{width:disabled?narrow:720,height:740},serviceWorkers:'block'});
      const forbidden=[],errors=[],requests=[];
      await page.route('**/*',route=>{
        const url=new URL(route.request().url());
        if(url.origin===origin&&paths.test(url.pathname)){requests.push(url.pathname);return route.continue();}
        forbidden.push(url.href);return route.abort();
      });
      page.on('pageerror',error=>errors.push(String(error)));
      await page.goto(origin+'/index.html');
      await page.waitForFunction(()=>!!window.syntheticDashboard,null,{timeout:10_000}).catch(error=>{
        throw new Error('Dashboard initialization: '+JSON.stringify({errors,forbidden}),{cause:error});
      });
      const inspect=()=>page.evaluate(()=>window.syntheticDashboard.inspect());
      const update=(id,reading)=>page.evaluate(([id,reading])=>window.syntheticDashboard.update(id,reading),[id,reading]);
      const text=async (label,expected)=>assert.equal((await page.locator(label).textContent()).trim(),expected);
      const thermometer='#amber-sensor';
      await text(thermometer,'21.3 °C (current)');
      await text('#blue-sensor','19.8 °C (stale, last reading)');
      const pick=async(id,roomId)=>{
        const {x,y}=await page.evaluate(id=>window.syntheticDashboard.pointFor(id),id);
        await page.mouse.click(x,y);
        assert.deepEqual((await inspect()).lastPick,{nodeId:id,roomId,trusted:true});
      };
      let beforePixel,afterPixel;
      if(disabled){
        assert.equal(await page.evaluate(()=>document.createElement('canvas').getContext('webgl2')===null),true);
        assert.equal(await page.locator('#fallback').isVisible(),true);
        assert.equal(await page.locator('#preview').isVisible(),false);
        assert.equal((await inspect()).mounts,0);
        await page.keyboard.press('Tab');
        assert.equal(await page.evaluate(()=>document.activeElement.id),'select-amber');
        await page.keyboard.press('Tab');
        assert.equal(await page.evaluate(()=>document.activeElement.id),'select-blue');
        await page.keyboard.press('Enter');
        await text('#selection','Selected: Blue room');
        assert.equal(await page.getByRole('button',{name:'Inspect Blue room'}).getAttribute('aria-pressed'),'true');
      }else{
        assert.equal(await page.locator('#fallback').isVisible(),false);
        assert.equal((await inspect()).mounts,1);
        assert.deepEqual((await inspect()).ids,['amber-room','amber-light-marker','blue-room','blue-light-marker']);
        await pick('blue-light-marker','blue');
        await text('#selection','Selected: Blue room');
        await page.setViewportSize({width:narrow,height:740});
        await page.waitForFunction(()=>document.getElementById('preview').width<=320);
        await pick('amber-room','amber');
        await text('#selection','Selected: Amber room');
        beforePixel=await page.evaluate(()=>window.syntheticDashboard.markerPixel('amber-light-marker'));
      }
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),narrow);
      await update('amber',{light:'on',sensor:{status:'current',value:22.4}});
      await text('#amber-light','On');
      await text(thermometer,'22.4 °C (current)');
      if(!disabled){
        afterPixel=await page.evaluate(()=>window.syntheticDashboard.markerPixel('amber-light-marker'));
        assert.ok(afterPixel[0]-beforePixel[0]>25,JSON.stringify({beforePixel,afterPixel}));
        assert.equal((await inspect()).unchanged,true);
        assert.equal((await inspect()).mounts,1);
      }
      await update('amber',{light:'on',sensor:{status:'stale',value:22.4}});
      await text(thermometer,'22.4 °C (stale, last reading)');
      await update('amber',{light:'unavailable',sensor:{status:'unavailable'}});
      await text('#amber-light','Unavailable');
      await text(thermometer,'Unavailable');
      if(!disabled){
        assert.equal((await inspect()).unchanged,true);
        await pick('amber-light-marker','amber');
      }else{
        assert.equal(await page.evaluate(()=>document.activeElement.id),'select-blue');
        assert.ok(requests.every(path=>!path.startsWith('/node_modules/')));
      }
      await page.evaluate(()=>{window.syntheticDashboard.dispose();window.syntheticDashboard.dispose();});
      const final=await inspect();
      assert.equal(final.disposed,true);
      assert.equal(final.liveObjects,0);
      assert.equal(final.geometryDisposals,disabled?0:4);
      await assert.rejects(page.evaluate(()=>window.syntheticDashboard.update('amber',{light:'off',
        sensor:{status:'unavailable'}})),/Dashboard disposed/);
      assert.deepEqual(forbidden,[]);
      assert.deepEqual(errors,[]);
      return {browser:browser.version(),viewport:narrow,mode:disabled?'text':'WebGL',mounts:final.mounts,
        geometryDisposals:final.geometryDisposals,beforePixel,afterPixel};
    }finally{await browser.close();}
  }
  console.log(JSON.stringify({fixture:'installed-interface-consumer',visual:await check(false),fallback:await check(true)}));
}finally{
  await new Promise(resolve=>server?server.close(resolve):resolve());
  rmSync(staging,{recursive:true,force:true});
}
