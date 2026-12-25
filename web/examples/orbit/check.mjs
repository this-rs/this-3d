// From web/ run node examples/orbit/check.mjs. No HTTP server or external assets.
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {engines} from '../../scripts/support/engines.mjs';
import {buildOrbit} from './offline.mjs';
import {readFile} from 'node:fs/promises';

const html=buildOrbit();
const browser=await chromium.launch({executablePath:engines().blink?.browser,headless:true,
  args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const errors=[];
try{
  const page=await browser.newPage({viewport:{width:1152,height:834},offline:true});
  page.on('pageerror',err=>errors.push(err.message));
  page.on('console',msg=>{if(msg.type()==='error')errors.push(msg.text());});
  page.on('request',req=>{if(!req.url().startsWith('data:'))errors.push(req.url());});
  await page.setContent(html);
  assert.deepEqual(errors,[]);
  const canvas=page.locator('canvas'),seek=page.locator('#seek'),play=page.locator('#play');
  const save=async()=>{
    const [download]=await Promise.all([page.waitForEvent('download'),page.locator('#save').click()]);
    const bytes=await readFile(await download.path());
    assert.equal(bytes.toString('ascii',1,4),'PNG');
    assert.ok(bytes.length>10000);
    return bytes;
  };
  const views=new Set();
  for(let i=0;i<3;i++){
    const pick=page.locator('nav button').nth(i);
    await pick.click();
    assert.equal(await pick.getAttribute('aria-pressed'),'true');
    assert.equal(await seek.inputValue(),String(i*300));
    views.add((await save()).toString('base64'));
  }
  assert.equal(views.size,3);
  await page.locator('#inspect').click();
  const close=await save();
  const {x,y,width,height}=await canvas.boundingBox();
  await page.mouse.move(x+width/2,y+height/2);
  await page.mouse.down();
  await page.mouse.move(x+width*.65,y+height*.48);
  await page.mouse.up();
  assert.ok(!(await save()).equals(close));
  await page.locator('#home').click();
  assert.ok(views.has((await save()).toString('base64')));
  await seek.fill('899');
  await play.click();
  await page.waitForFunction(()=>document.querySelector('#play').textContent==='Rejouer');
  await play.click();
  await page.waitForFunction(()=>Number(document.querySelector('#seek').value)>0 && Number(document.querySelector('#seek').value)<300);
  await play.click();
  assert.equal(await play.textContent(),'Lecture');
  for(const [w,h] of [[390,844],[844,390],[320,568]]){
    await page.setViewportSize({width:w,height:h});
    await page.locator('#inspect').click();
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    assert.ok(await page.locator('#save').isVisible());
    assert.ok((await canvas.boundingBox()).height>140);
    await save();
  }
  assert.deepEqual(errors,[]);
  console.log('Chromium',browser.version(),'offline WebGL, cuts, PNG export, inspection, rotation, reset, seek, replay and mobile layouts passed');
}finally{await browser.close();}
