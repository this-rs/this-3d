// From web/ run node examples/orbit/check.mjs. No HTTP server or external assets.
import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {engines} from '../../scripts/support/engines.mjs';
import {buildOrbit} from './offline.mjs';
import {createProbe} from './probe.js';
import {readFile} from 'node:fs/promises';

// Keep the full model and the UVs on the solar cells when compacting the
// untextured fittings. Count only the buffers uploaded for probe geometry.
let triangles=0,bytes=0,textured=0;
for(const {geometry,material} of createProbe().children){
  const {index,attributes}=geometry;
  assert.equal(attributes.position.count,attributes.normal.count);
  if(material.map){
    textured++;
    assert.equal(attributes.uv.count,attributes.position.count);
  }else assert.equal(attributes.uv,undefined);
  assert.ok(index.array.every(i=>i<attributes.position.count));
  triangles+=index.count/3;
  bytes+=index.array.byteLength;
  for(const attr of Object.values(attributes))bytes+=attr.array.byteLength;
}
assert.ok(textured>0);
assert.equal(triangles,45588);
assert.ok(bytes<=1030000,`probe geometry exceeds budget: ${bytes} bytes`);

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
  // Drive a burst within one task. Only the final state is paintable.
  // Count indexed draws on the canvas separately from offscreen shadow passes.
  const draws=await page.evaluate(async()=>{
    const canvas=document.querySelector('canvas'),gl=canvas.getContext('webgl2');
    const seek=document.querySelector('#seek');
    const original=gl.drawElements;
    let color=0,depth=0;
    gl.drawElements=function(...args){
      if(this.getParameter(this.DRAW_FRAMEBUFFER_BINDING))depth++;
      else color++;
      return original.apply(this,args);
    };
    const go=t=>{seek.value=t;seek.dispatchEvent(new Event('input'));};
    const sample=async fn=>{
      color=depth=0;
      fn();
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      return {color,depth,tick:seek.valueAsNumber};
    };
    try{
      const first=await sample(()=>go(146));
      const burst=await sample(()=>{for(let t=147;t<=246;t++)go(t);});
      const turn=await sample(()=>{
        for(let i=0;i<32;i++)canvas.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight'}));
      });
      const resume=await sample(()=>go(250));
      const eclipse=await sample(()=>go(605));
      const sunrise=await sample(()=>go(790));
      return {first,burst,turn,resume,eclipse,sunrise};
    }finally{gl.drawElements=original;}
  });
  const {first,burst,turn,resume,eclipse,sunrise}=draws;
  assert.ok(first.color>0 && first.depth>0);
  assert.deepEqual(burst,{...first,tick:246});
  assert.deepEqual(turn,{...burst,depth:0});
  assert.deepEqual(resume,{...first,tick:250});
  assert.deepEqual(eclipse,{...first,depth:0,tick:605});
  assert.deepEqual(sunrise,{...first,tick:790});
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
  console.log('Chromium',browser.version(),'offline WebGL, batched input, shadow reuse, cuts, PNG export, inspection, rotation, reset, seek, replay and mobile layouts passed');
}finally{await browser.close();}
