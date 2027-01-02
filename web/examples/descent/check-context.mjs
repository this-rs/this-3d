// Exercise the real WEBGL_lose_context extension. No simulated adapter,
// driver strings, fake GL calls or alternate frames. --gpu uses the shipped
// hardware-only build and requires working local graphics.
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {engines} from '../../scripts/support/engines.mjs';
import {buildDescent} from './offline.mjs';
import {buildName} from './version.js';

const gpu=process.argv.includes('--gpu');
const html=buildDescent(undefined,gpu?{gpuOnly:true}:{webgl:true});
const browser=await chromium.launch({executablePath:engines().blink?.browser,headless:true,
  args:['--disable-dev-shm-usage',...gpu?['--enable-gpu']:['--use-angle=swiftshader','--enable-unsafe-swiftshader']]});
try{
  const page=await browser.newPage({offline:true,viewport:{width:720,height:405}});
  const path='http://127.0.0.1/nadir.html?rendu=local';
  const errors=[],requests=[];
  page.setDefaultTimeout(90000);
  page.on('pageerror',error=>errors.push(error.message));
  page.on('console',message=>{
    if(message.type()==='error'||message.text().includes('INVALID_OPERATION'))errors.push(message.text());
  });
  page.on('request',req=>{if(/^https?:/.test(req.url()))requests.push(req.url());});
  await page.route(path,route=>route.fulfill({body:html,contentType:'text/html; charset=utf-8'}));
  await page.addInitScript(()=>{
    const get=HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext=function(...args){
      const gl=get.apply(this,args);
      if(!window.probe&&args[0]==='webgl2'&&gl){
        const p=window.probe={gl,canvas:this,restored:0,losses:[],draws:0};
        const draw=gl.drawElements;
        gl.drawElements=function(...args){
          const result=draw.apply(this,args);
          if(!gl.isContextLost()&&gl.drawingBufferWidth===720)p.draws++;
          return result;
        };
        p.interrupt=delay=>{
          const extension=gl.getExtension('WEBGL_lose_context');
          if(!extension)throw Error('Missing WEBGL_lose_context');
          this.addEventListener('webglcontextlost',event=>{
            setTimeout(()=>{
              p.losses.push(event.defaultPrevented);
              extension.restoreContext();
            },delay);
          },{once:true});
          extension.loseContext();
        };
        this.addEventListener('webglcontextrestored',()=>{
          p.restored++;
          p.draws=0;
          // The player has a renderer, but its workers are still busy.
          if(p.restored===1)setTimeout(()=>p.interrupt(3500),10);
        });
        // A context can be lost before getContextAttributes(), even
        // before Three has installed a listener on the canvas.
        p.interrupt(120);
      }
      return gl;
    };
  });
  await page.goto(path+'#monde');
  async function ready(n){
    await page.waitForFunction(count=>{
      const p=window.probe;
      return p.restored===count&&p.draws>0&&!p.gl.isContextLost()&&document.querySelector('#status').hidden;
    },n);
    const info=await page.evaluate(()=>{
      const {gl,canvas,losses}=window.probe;
      const coords=document.querySelector('#coords').value;
      return {same:document.querySelector('canvas')===canvas&&gl===canvas.getContext('webgl2'),
        errors:gl.getError(),samples:gl.getParameter(gl.SAMPLES),stencil:gl.getContextAttributes().stencil,
        hdr:!!gl.getExtension('EXT_color_buffer_float'),losses,coords};
    });
    assert.equal(info.same,true);
    assert.deepEqual(info.losses,Array(n).fill(true));
    assert.equal(info.errors,0);
    assert.ok(info.samples>=4&&info.stencil&&info.hdr);
    assert.deepEqual(requests,[path]);
    assert.deepEqual(errors,[]);
    console.log(n,'restorations, full-size terrain drawn on original context',info.coords);
    return info.coords;
  }
  const first=await ready(2);
  await page.mouse.move(350,200);
  await page.mouse.down();
  // Both pointer moves can arrive while a single GPU frame is pending.
  // Compare restoration against the *final* pose, never an intermediate
  // coordinate label left on screen by a busy renderer.
  async function dragTo(x,y,before){
    await page.mouse.move(x,y);
    await page.waitForFunction(value=>document.querySelector('#coords').value!==value,before);
    return page.locator('#coords').evaluate(output=>output.value);
  }
  const middle=await dragTo(382,207,first);
  const destination=await dragTo(415,215,middle);
  await page.waitForTimeout(140);
  await page.mouse.up();
  const position=await page.evaluate(()=>{
    window.probe.interrupt(4800);
    return document.querySelector('#coords').value;
  });
  assert.equal(position,destination);
  await page.waitForSelector('#status:not(.replay) .actions:not([hidden])');
  const report=await page.locator('#status pre').innerText();
  assert.ok(report.includes(buildName));
  assert.match(report,/Dernière image demandée · [0-9.]+ %/);
  assert.match(report,/Dernière image confirmée par le GPU|Aucune image confirmée par le GPU/);
  assert.equal(await ready(3),position);
  await page.mouse.wheel(0,100);
  await page.waitForFunction(()=>document.querySelector('#seek').valueAsNumber>0);
  assert.deepEqual(errors,[]);
  console.log('Zoom resumed after a loss longer than four seconds.');
  await page.evaluate(()=>window.probe.interrupt(120));
  await page.waitForFunction(()=>window.probe.restored===4&&
    document.querySelector('#render-state').textContent.includes('en pause'));
  await page.waitForTimeout(500);
  assert.equal(await page.evaluate(()=>window.probe.draws),0,'Repeated loss replayed without input');
  await page.locator('#status .actions button').click();
  await ready(4);
  console.log('Repeated loss paused until an explicit restart on the restored canvas.');
  await page.goto('about:blank');
  assert.deepEqual(errors,[],'no stale WebGL objects at teardown');
}finally{await browser.close();}
