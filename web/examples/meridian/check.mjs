// node examples/meridian/check.mjs from web/. All rendering is offline.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {launch} from './browser.mjs';
import {buildMeridian} from './offline.mjs';

const html=buildMeridian();
const browser=await launch();
const errors=[];
async function open(javaScriptEnabled=true,width=960,height=780){
  const page=await browser.newPage({offline:true,javaScriptEnabled,viewport:{width,height}});
  page.on('pageerror',err=>errors.push(err.message));
  page.on('request',req=>{if(!/^(data|blob):/.test(req.url()))errors.push(req.url());});
  return page;
}

try{
  for(const scripts of [false,true]){
    const preview=await open(scripts,390,844);
    if(scripts)await preview.evaluate(()=>{
      const get=HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext=function(type,...args){
        return type==='webgl2'?null:get.call(this,type,...args);
      };
    });
    await preview.setContent(html);
    assert.ok(await preview.locator('#play').isHidden());
    const photos=preview.locator('#gallery img');
    assert.equal(await photos.count(),4);
    for(const photo of await photos.all()){
      await photo.scrollIntoViewIfNeeded();
      await photo.evaluate(image=>image.decode());
      assert.ok(await photo.isVisible());
    }
    assert.ok(await preview.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await preview.close();
  }

  const page=await open();
  page.on('console',msg=>{if(msg.type()==='error')errors.push(msg.text());});
  await page.setContent(html);
  assert.deepEqual(errors,[]);
  assert.ok(await page.locator('#gallery').isHidden());
  assert.ok(await page.locator('#meter').isVisible());
  assert.equal(await page.locator('#adapter').innerText(),'Logiciel');
  assert.equal(await page.locator('#fps').innerText(),'Pause');
  const canvas=page.locator('canvas'),seek=page.locator('#seek'),play=page.locator('#play');
  // Sample the exported WebGL drawing buffer independently of the overlay.
  async function frame(button='#save'){
    const [download]=await Promise.all([page.waitForEvent('download',{timeout:90000}),page.locator(button).click()]);
    const png=await readFile(await download.path());
    assert.equal(png.toString('ascii',1,4),'PNG');
    return sample('data:image/png;base64,'+png.toString('base64'));
  }
  function sample(url){
    return page.evaluate(async src=>{
      const image=new Image();
      image.src=src;
      await image.decode();
      const ctx=new OffscreenCanvas(48,27).getContext('2d');
      ctx.imageSmoothingQuality='high';
      ctx.drawImage(image,0,0,48,27);
      const rgba=ctx.getImageData(0,0,48,27).data;
      const luma=[];
      for(let i=0;i<rgba.length;i+=4)luma.push(.213*rgba[i]+.715*rgba[i+1]+.072*rgba[i+2]);
      return luma;
    },url);
  }
  const distance=(a,b)=>a.reduce((sum,value,i)=>sum+Math.abs(value-b[i]),0)/a.length;
  const shots=[];
  for(const tick of [0,240,480]){
    const cut=`nav button[data-tick="${tick}"]`;
    await page.locator(cut).click();
    await page.locator(cut+'[aria-pressed="true"]').waitFor();
    assert.equal(await seek.inputValue(),String(tick));
    const pixels=await frame();
    assert.ok(Math.max(...pixels)-Math.min(...pixels)>30,`flat image at ${tick}`);
    assert.ok(shots.every(previous=>distance(previous,pixels)>5),`repeated shot at ${tick}`);
    shots.push(pixels);
  }
  // Check content as well as file format. A missing metal shader still
  // leaves visible numerals and glass, and would pass a simple range test.
  const refs=await page.locator('#gallery img').evaluateAll(imgs=>imgs.map(img=>img.src));
  const errorsByShot=[];
  for(const [index,tick] of [0,249,548].entries()){
    await seek.fill(String(tick));
    const ref=await sample(refs[index]);
    const live=await frame();
    const delta=distance(ref,live);
    errorsByShot.push(delta.toFixed(2));
    assert.ok(delta<12,`gallery and live scene differ at ${tick}: ${delta}`);
    if(index===1){
      const photo=await frame('#photo');
      assert.ok(distance(ref,photo)<10,'off-axis integration differs from reference');
      assert.ok(distance(live,photo)>.1,'photo produced only the live image');
      assert.ok(distance(live,await frame())<.2,'photo changed the live camera');
    }
  }
  console.log('Mean absolute luma errors against Photo gallery (0-255)',errorsByShot);
  await page.locator('nav button[data-tick="480"]').click();
  await canvas.press('ArrowRight');
  const turned=distance(shots[2],await frame());
  assert.ok(turned>.5,'camera did not move');
  await page.locator('#home').click();
  assert.ok(distance(shots[2],await frame())<turned/2,'camera did not reset');
  await seek.fill('719');
  await play.click();
  await page.waitForFunction(()=>document.querySelector('#seek').valueAsNumber===720);
  await play.click();
  await page.waitForFunction(()=>document.querySelector('#seek').valueAsNumber<240);
  await page.waitForFunction(()=>/^\d+,\d i\/s$/.test(document.querySelector('#fps').textContent));
  await play.click();
  await page.setViewportSize({width:390,height:844});
  await page.waitForFunction(()=>{
    const c=document.querySelector('canvas');
    const size=document.querySelector('#resolution').textContent;
    return c.width<390&&size===c.width+'×'+c.height;
  });
  assert.ok(await page.locator('#meter').isVisible());
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  assert.ok(await canvas.isVisible());
  // Start cold. In the workshop the slider moves the camera only.
  await page.locator('nav button[data-tick="0"]').click();
  await page.locator('#empty').click();
  assert.ok(await page.locator('main.workshop').isVisible());
  assert.equal(await page.locator('#winding').textContent(),'0 %');
  assert.equal(await page.locator('#motion').textContent(),'Arrêté');
  await seek.fill('720');
  await page.locator('#wind').click();
  await page.waitForFunction(()=>Number(document.querySelector('#beats').textContent)>0);
  await page.locator('#brake').click();
  await page.waitForFunction(()=>document.querySelector('#play').textContent==='Lecture');
  assert.equal(await page.locator('#motion').textContent(),'Freiné');
  const held=await page.locator('#beats').textContent();
  const reserve=await page.locator('#gauge').evaluate(g=>g.value);
  assert.ok(reserve>0 && reserve<=.25);
  await page.locator('nav button[data-tick="240"]').click();
  assert.equal(await page.locator('#beats').textContent(),held);
  await page.locator('#brake').click();
  await page.waitForFunction(n=>Number(document.querySelector('#beats').textContent)>n,Number(held));
  await page.locator('#film').click();
  assert.equal(await page.locator('#beats').textContent(),'0');
  assert.equal(await page.locator('#winding').textContent(),'75 %');
  assert.equal(await seek.inputValue(),'0');
  // Inspect the actual next release, then advance while the camera is fixed.
  await page.locator('#inspect').click();
  assert.ok(await seek.isHidden());
  assert.equal(await page.locator('#speed').inputValue(),'.02');
  assert.equal(await page.locator('#inspect').getAttribute('aria-pressed'),'true');
  await page.locator('#speed').selectOption('.01');
  await page.locator('#lift').click();
  assert.equal(await play.textContent(),'Lecture');
  const phase=page.locator('#phase');
  const measure=async()=>{
    const text=await phase.textContent();
    assert.match(text,/^Levée \d+ % · [\d,]+ ms$/);
    return parseFloat(text.split(' · ')[1].replace(',','.'));
  };
  const start=await measure();
  const current=await page.locator('#beats').textContent();
  await page.locator('#step').click();
  assert.ok(Math.abs((await measure())-start-1.25)<.011);
  assert.equal(await page.locator('#beats').textContent(),current);
  const closeUp=await frame();
  assert.ok(distance(closeUp,shots[2])>10,'missing escapement camera');
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.locator('#lift').click();
  assert.equal(Number(await page.locator('#beats').textContent()),Number(current)+1);
  for(const [width,height] of [[568,320],[844,390]]){
    await page.setViewportSize({width,height});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth &&
      document.querySelector('.bench').getBoundingClientRect().bottom<=innerHeight));
  }
  await page.locator('nav button[data-tick="240"]').click();
  assert.ok(await seek.isVisible());
  assert.ok(await phase.isHidden());
  assert.equal(Number(await page.locator('#beats').textContent()),Number(current)+1);
  await page.locator('#film').click();
  assert.equal(await page.locator('#beats').textContent(),'0');
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  assert.deepEqual(errors,[]);
  console.log('Chromium',browser.version(),'offline gallery, WebGL shots, PNG, orbit, reset, seek, replay, mobile layout and mechanical workshop passed');
}finally{await browser.close();}
