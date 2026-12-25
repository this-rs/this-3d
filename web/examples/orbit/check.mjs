// From web/ run node examples/orbit/check.mjs. No HTTP server or external assets.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import gallery from './gallery.json' with {type:'json'};
import {chromium} from 'playwright-core';
import {engines} from '../../scripts/support/engines.mjs';
import {buildOrbit} from './offline.mjs';
import {createProbe} from './probe.js';
import {solarVisibility} from './flight.js';
import {polarRadius,sunRadius} from './sky.js';
import {Vector3} from 'three';
import {readFile} from 'node:fs/promises';

// A tangent crosses the centre of the solar disc at either radius.
const pole=new Vector3(0,1,0),sun=new Vector3(0,0,-1);
const visible=(x,y,z=-3)=>solarVisibility(new Vector3(x,y,z),pole,sun);
assert.equal(visible(0,0),0);
assert.equal(visible(0,0,3),1);
assert.equal(visible(1,0),.5);
assert.ok(Math.abs(visible(0,polarRadius)-.5)<1e-10);
assert.equal(visible(0,1),1);
const crossing=[-2,-.5,0,.5,2].map(k=>visible(1+3*k*sunRadius,0));
assert.equal(crossing[0],0);
assert.equal(crossing.at(-1),1);
assert.ok(crossing.slice(1).every((f,i)=>f>crossing[i]));
assert.ok(Math.abs(crossing[1]+crossing[3]-1)<1e-10);

// Keep the full model and the UVs on the solar cells when compacting the
// untextured fittings. Count only the buffers uploaded for probe geometry.
let triangles=0,bytes=0,textured=0;
const original=createProbe({compact:false}).children;
const compact=createProbe().children;
assert.equal(compact.length,original.length);
for(const [batch,{geometry,material}] of compact.entries()){
  const {index,attributes}=geometry;
  assert.equal(attributes.position.count,attributes.normal.count);
  if(material.map){
    textured++;
    assert.equal(attributes.uv.count,attributes.position.count);
  }else assert.equal(attributes.uv,undefined);
  assert.ok(index.array.every(i=>i<attributes.position.count));
  // Walk each triangle in draw order, including repeated corners. Compare
  // raw float words so even a changed sign bit or one altered UV is visible.
  const source=original[batch];
  assert.equal(!!material.map,!!source.material.map);
  const expanded=geometry.toNonIndexed(),reference=source.geometry.toNonIndexed();
  for(const name of material.map?['position','normal','uv']:['position','normal']){
    const words=mesh=>{
      const a=mesh.attributes[name].array;
      return new Uint32Array(a.buffer,a.byteOffset,a.length);
    };
    const a=words(expanded),b=words(reference);
    assert.equal(a.length,b.length);
    const changed=a.findIndex((v,i)=>v!==b[i]);
    assert.equal(changed,-1,`probe batch ${batch} changed ${name} word ${changed}`);
  }
  triangles+=index.count/3;
  bytes+=index.array.byteLength;
  for(const attr of Object.values(attributes))bytes+=attr.array.byteLength;
}
assert.ok(textured>0);
assert.equal(triangles,45588);
assert.ok(bytes<=1030000,`probe geometry exceeds budget: ${bytes} bytes`);

// Inspect RGB at the common comparison resolution. Sliding the window
// by one pixel also catches defects straddling a tile boundary.
function difference(a,b){
  const width=96,height=54,side=8;
  assert.equal(a.length,width*height*4);
  assert.equal(b.length,a.length);
  const squared=new Float64Array(width*height);
  let sum=0,peak=0,patch=0;
  for(let i=0;i<squared.length;i++)for(let c=0;c<3;c++){
    const d=a[4*i+c]-b[4*i+c];
    peak=Math.max(peak,Math.abs(d));
    sum+=d*d;
    squared[i]+=d*d;
  }
  for(let y=0;y<=height-side;y++)for(let x=0;x<=width-side;x++){
    let area=0;
    for(let j=0;j<side;j++)for(let i=0;i<side;i++)area+=squared[(y+j)*width+x+i];
    patch=Math.max(patch,area);
  }
  return {rms:Math.sqrt(sum/(3*width*height)),patch:Math.sqrt(patch/(3*side*side)),peak};
}
const matches=({rms,patch,peak})=>rms<8 && patch<24 && peak<128;

// These defects fit under the old whole-frame limit. One 150-level
// pixel still passes the patch test, while the 8×16 block passes peak.
const black=new Uint8Array(96*54*4);
assert.ok(matches(difference(black,black)));
for(const [width,height,delta] of [[5,1,255],[8,16,50],[1,1,150]]){
  const image=black.slice();
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const offset=((y+7)*96+x+11)*4;
    image.fill(delta,offset,offset+3);
  }
  const score=difference(black,image);
  assert.ok(score.rms<8 && !matches(score));
}

const html=buildOrbit();
assert.deepEqual(gallery.frames.map(f=>f.tick),[165,360,692]);
for(const {file,sha256} of gallery.frames){
  const jpeg=await readFile(new URL(file,import.meta.url));
  assert.equal(createHash('sha256').update(jpeg).digest('hex'),sha256,
    `reference changed without updating gallery.json: ${file}`);
}
const browser=await chromium.launch({executablePath:engines().blink?.browser,headless:true,
  args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const errors=[];
try{
  // A viewer may disable scripts altogether or expose a canvas without WebGL.
  for(const javaScriptEnabled of [false,true]){
    const preview=await browser.newPage({offline:true,javaScriptEnabled,viewport:{width:390,height:844}});
    if(javaScriptEnabled)await preview.evaluate(()=>{
      const get=HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext=function(type,...args){
        return type==='webgl2'?null:get.call(this,type,...args);
      };
    });
    await preview.setContent(html);
    if(javaScriptEnabled)await preview.getByText(/pas pu démarrer/).waitFor();
    assert.ok(await preview.locator('#gallery').isVisible());
    assert.ok(await preview.locator('#play').isHidden());
    const photos=preview.locator('figure img');
    assert.equal(await photos.count(),3);
    for(const photo of await photos.all()){
      await photo.scrollIntoViewIfNeeded();
      await photo.evaluate(image=>image.decode());
      assert.ok(await photo.evaluate(image=>image.naturalWidth===1600 && image.naturalHeight===900));
    }
    assert.ok(await preview.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await preview.close();
  }
  const page=await browser.newPage({viewport:{width:1152,height:834},offline:true});
  page.on('pageerror',err=>errors.push(err.message));
  page.on('console',msg=>{if(msg.type()==='error')errors.push(msg.text());});
  page.on('request',req=>{if(!req.url().startsWith('data:'))errors.push(req.url());});
  await page.setContent(html);
  assert.deepEqual(errors,[]);
  assert.ok(await page.locator('#gallery').isHidden());
  assert.ok(await page.locator('canvas').isVisible());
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
  // Compare fresh canvas exports against the gallery at a common scale.
  // Spatial averaging tolerates different MSAA coverage and JPEG rounding.
  for(const [index,{tick}] of gallery.frames.entries()){
    await seek.fill(String(tick));
    const png=await save();
    const [a,b]=await page.evaluate(async({index,src})=>{
      const reference=document.querySelectorAll('figure img')[index];
      reference.loading='eager';
      const frame=new Image();
      frame.src=src;
      await Promise.all([reference.decode(),frame.decode()]);
      const ctx=new OffscreenCanvas(96,54).getContext('2d');
      ctx.imageSmoothingQuality='high';
      function sample(image){
        ctx.drawImage(image,0,0,96,54);
        return Array.from(ctx.getImageData(0,0,96,54).data);
      }
      return [sample(reference),sample(frame)];
    },{index,src:'data:image/png;base64,'+png.toString('base64')});
    const score=difference(a,b);
    console.log('Gallery comparison, tick',tick,score);
    assert.ok(matches(score),`render diverged from gallery at tick ${tick}`);
  }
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
  await canvas.evaluate(c=>c.getContext('webgl2').getExtension('WEBGL_lose_context').loseContext());
  await page.locator('#gallery').waitFor();
  assert.ok(await play.isHidden());
  assert.deepEqual(errors,[]);
  console.log('Chromium',browser.version(),'static gallery, context loss, eclipse, offline WebGL, batched input, shadow reuse, cuts, PNG export, inspection, rotation, reset, seek, replay and mobile layouts passed');
}finally{await browser.close();}
