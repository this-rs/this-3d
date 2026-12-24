const assert = require('node:assert/strict');
const {chromium} = require('playwright-core');
const {resolve} = require('node:path');
const {pathToFileURL} = require('node:url');
const origin = 'https://optics.test';
const {opticsRoute} = require('./support/optics-route.cjs');

// Two hosts tell the one shader of the graphics path where things are, each by its own arithmetic: a pixel in ten thousand may
// be on the other side of an edge, or a byte away. Everything else is exact.
const DRIFT = 24;

// The right canvas displays top-down RGBA. Read back the left WebGL surface
// independently and account for its bottom-up rows. Reject blank image pairs.
// `drift` is how many of their pixels may be apart.
async function exact(page, drift = 0) {
  const result=await page.evaluate(drift=>{
    const a=document.getElementById('three'),b=document.getElementById('rust');
    const w=b.width,h=b.height;
    if(a.width!==w||a.height!==h)throw Error('Mismatched surface dimensions');
    const ref=b.getContext('2d').getImageData(0,0,w,h).data;
    const captures=window.__opticsPair?.captures;
    let bytes;
    if(captures){
      if(captures.size!==2||!captures.has(a))throw Error('Expected two independent WebGL readbacks');
      bytes=captures.get(a);
      const peer=[...captures.entries()].find(([canvas])=>canvas!==a)[1];
      if(bytes.length!==ref.length||peer.length!==ref.length)throw Error('Wrong framebuffer dimensions');
      let apart=0;
      for(let i=0;i<bytes.length;i+=4)if([0,1,2,3].some(k=>bytes[i+k]!==peer[i+k]))apart++;
      if(apart>drift)throw Error('Paired WebGL mismatch on '+apart+' pixels');
    }else{
      const gl=a.getContext('webgl2');
      bytes=new Uint8Array(w*h*4);
      gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,bytes);
      if(gl.getError()!==gl.NO_ERROR)throw Error('WebGL readback failed');
    }
    let changed=0, energy=0;
    for(let y=0;y<h;y++)for(let x=0;x<w*4;x+=4){
      const at=(h-1-y)*w*4+x, to=y*w*4+x;
      if([0,1,2,3].some(k=>bytes[at+k]!==ref[to+k]))changed++;
      energy+=ref[to]+ref[to+1]+ref[to+2];
    }
    return {changed,energy,pixels:w*h};
  },drift);
  assert.ok(result.energy>100000);
  assert.ok(result.changed<=drift,result.changed+' pixels apart');
  return result.pixels;
}

// Raster contexts can discard their drawing buffers immediately after
// presentation. Take a separate read into fresh bytes while each default
// framebuffer is still valid. Do not alter the renderer or reuse its arrays.
async function paired(page,mode,action){
  await page.evaluate(()=>{
    const proto=WebGL2RenderingContext.prototype;
    const read=proto.readPixels, captures=new Map();
    window.__opticsPair={captures,restore(){proto.readPixels=read;delete window.__opticsPair;}};
    proto.readPixels=function(...args){
      const result=read.apply(this,args);
      const [x,y,w,h,format,type]=args;
      if(x===0 && y===0 && w===this.drawingBufferWidth && h===this.drawingBufferHeight &&
        format===this.RGBA && type===this.UNSIGNED_BYTE && !this.getParameter(this.READ_FRAMEBUFFER_BINDING)){
        const bytes=new Uint8Array(w*h*4);
        read.call(this,0,0,w,h,format,type,bytes);
        if(this.getError()!==this.NO_ERROR)throw Error('Paired WebGL readback failed');
        captures.set(this.canvas,bytes);
      }
      return result;
    };
  });
  try {
    const frame=await action();
    assert.equal(frame.mode,mode);
    assert.equal(frame.reference,'pair');
    const drift=mode==='gpu'?DRIFT:0;
    assert.ok(Number(frame.changed)<=drift,'Paired drift '+JSON.stringify(frame));
    const pixels=await exact(page,drift);
    assert.equal(pixels,Number(frame.total));
    console.log('Three.js ↔ Leptos',mode,drift?frame.changed+' pixels apart':'exact RGBA','in two contexts and on the display',
      pixels,'pixels, IOR',frame.ior,'x',frame.x);
    return frame;
  } finally {await page.evaluate(()=>window.__opticsPair.restore());}
}

// Exercise real module resolution, fetch, WebGL and WASM without a network or server.
async function check(browser, viewport) {
  const page = await browser.newPage({viewport});
  page.setDefaultTimeout(120000); // Paired GPU draws can run in software on CI.
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type()==='error') errors.push(m.text()); });
  await page.context().route('**/*', opticsRoute(origin,errors));
  const control = id => page.locator('#'+id);
  const state = () => control('status').evaluate(s => ({...s.dataset}));
  async function ready(previous = 0) {
    await page.waitForFunction(frame => {
      const {state, frame:next} = document.querySelector('#status').dataset;
      return state==='error'||state==='partial'||Number(next)>frame;
    }, previous);
    const s = await state();
    assert.equal(s.state,'ready',[...errors,...await page.locator('.error,#status').allTextContents()].join('\n'));
    const metrics=await control('comparison').evaluate(el=>({...el.dataset}));
    assert.ok(Number(metrics.total)>0);
    const count=k=>Number(metrics[k]);
    assert.equal(count('small')+count('moderate')+count('large'),count('changed'));
    assert.equal(count('onLens')+count('outsideLens'),count('changed'));
    assert.ok(count('onLens')<=count('lensTotal'));
    assert.ok(count('outsideLens')<=count('total')-count('lensTotal'));
    assert.equal(count('large')>0,count('max')>=16);
    assert.equal(count('moderate')+count('large')>0,count('max')>=4);
    const reported=await page.locator('.diagnostics dd').evaluateAll(items=>
      items.map(item=>Number(item.textContent.replace(/\s/g,''))));
    assert.deepEqual(reported,['small','moderate','large','onLens','outsideLens'].map(count));
    const cpu=s.mode==='strict'||await control('cpu-reference').isChecked();
    assert.equal(s.reference,cpu?'cpu':'pair');
    if(s.mode==='strict'||s.reference==='pair')
      assert.ok(Number(metrics.changed)<=(s.mode==='gpu'?DRIFT:0),'Displayed RGBA drift '+JSON.stringify(metrics));
    return {...s,...metrics};
  }
  async function change(action) {
    const {frame} = await state();
    await action();
    return ready(Number(frame));
  }
  // Take compositor screenshots. A presented WebGL drawing buffer can already
  // be cleared when readPixels is called outside the render callback.
  async function pixels(id) {
    const png = await control(id).screenshot();
    return page.evaluate(async encoded => {
      const bytes = Uint8Array.from(atob(encoded), c=>c.charCodeAt(0));
      const bitmap = await createImageBitmap(new Blob([bytes],{type:'image/png'}));
      const ctx = new OffscreenCanvas(84,56).getContext('2d');
      ctx.drawImage(bitmap,0,0,84,56);
      bitmap.close();
      return Array.from(ctx.getImageData(0,0,84,56).data);
    },png.toString('base64'));
  }
  const both = async () => ({three:await pixels('three'), rust:await pixels('rust')});
  function changed(before,after,reason) {
    for (const id of ['three','rust']) {
      const delta = after[id].filter((v,i)=>Math.abs(v-before[id][i])>15).length;
      assert.ok(delta>100,id+' did not visibly respond to '+reason+' (changed channels: '+delta+')');
    }
  }

  await page.goto(origin+'/examples/optics/index.html');
  const initial = await ready();
  assert.equal(initial.ior,'1.52');
  assert.equal(initial.execution,'workers');
  assert.equal(initial.x,'0');
  assert.equal(initial.transmission,'on');
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth));
  for (const id of ['three','rust']) {
    assert.deepEqual(await control(id).evaluate(c=>[c.width,c.height]),[600,400]);
  }
  await exact(page);
  const glass = await both();
  const replay=await change(()=>control('replay').click());
  assert.equal(replay.ior,'2.11');
  assert.equal(replay.x,'0.09');
  assert.equal(replay.history,'0.65');
  await exact(page);
  changed(glass,await both(),'high-index replay');
  const selectMode=kind=>change(()=>page.locator('input[value="'+kind+'"]').check());
  assert.ok(!await control('cpu-reference').isChecked());
  await paired(page,'raster',()=>selectMode('raster'));
  const raster=await change(()=>control('cpu-reference').check());
  assert.equal(raster.mode,'raster');
  assert.equal(raster.reference,'cpu');
  console.log('Three raster vs Rust',raster.changed,'/',raster.total,'max',raster.max,'MAE',raster.mae);
  assert.ok(Number(raster.changed)>1000);
  assert.ok((await pixels('three')).some((v,i)=>i%4===0&&v>175));
  const gpu=await selectMode('gpu');
  assert.ok(await control('history').isDisabled());
  function closeToRust(frame){
    console.log('GPU vs Rust',frame.shape,frame.changed,'/',frame.total,'max',frame.max,'MAE',frame.mae);
    assert.equal(frame.mode,'gpu');
    assert.equal(frame.reference,'cpu');
    // The two follow one law: what is off is the rounding of a byte, and a pixel or two in ten thousand on the edge of something.
    assert.ok(Number(frame.mae)<.003 && Number(frame.changed)/Number(frame.total)<.004,
      'GPU image drift '+JSON.stringify(frame));
  }
  closeToRust(gpu);
  if(viewport.width>600) {
    for(const shape of ['cylinder','slab','capsule']){
      const current=await change(()=>control('shape').selectOption(shape));
      closeToRust(current);
    }
    // The capsule is not in the program compiled for the other shapes: both hosts change it, and change it back.
    await paired(page,'gpu',()=>change(()=>control('cpu-reference').uncheck()));
    await change(()=>control('shape').selectOption('sphere'));
    closeToRust(await change(()=>control('cpu-reference').check()));
    await control('guide').selectOption('delta');
    await control('guide').selectOption('color');
  }
  const edge=await change(()=>control('replay-edge').click());
  assert.equal(edge.mode,'gpu');
  assert.equal(await control('quality').inputValue(),'600');
  assert.equal(await control('history').inputValue(),'0');
  function reportEdge(frame,kind){
    assert.equal(frame.mode,kind);
    assert.equal(frame.ior,'1.52');
    assert.equal(frame.x,'0.8');
    assert.equal(frame.transmission,'on');
    assert.equal(frame.shape,'sphere');
    assert.equal(frame.samples,'4');
    assert.equal(frame.total,'240000');
    assert.equal(frame.history,'0');
    assert.equal(frame.lensTotal,edge.lensTotal);
    assert.ok(Number(frame.lensTotal)>40000 && Number(frame.lensTotal)<80000);
    console.log('Off-axis sphere 1.52 x=+0.80 m 600x400 4x',kind,frame.reference,viewport.width,
      'different',frame.changed,'/',frame.total,'max',frame.max,'MAE',frame.mae,
      'Δ1–3',frame.small,'Δ4–15',frame.moderate,'Δ16+',frame.large,
      'on lens',frame.onLens,'of',frame.lensTotal,'outside',frame.outsideLens);
  }
  reportEdge(edge,'gpu');
  closeToRust(edge);
  const rasterEdge=await selectMode('raster');
  assert.equal(rasterEdge.reference,'cpu');
  assert.ok(Number(rasterEdge.changed)>1000);
  reportEdge(rasterEdge,'raster');
  const matchedRaster=await paired(page,'raster',()=>change(()=>control('cpu-reference').uncheck()));
  reportEdge(matchedRaster,'raster');
  if(viewport.width>600)reportEdge(await paired(page,'gpu',()=>selectMode('gpu')),'gpu');
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth));
  reportEdge(await selectMode('strict'),'strict');
  await exact(page);
  await change(()=>control('reset').click());
  await exact(page);
  await change(()=>control('quality').selectOption('336'));
  if(viewport.width<=600){
    const small=await paired(page,'gpu',()=>selectMode('gpu'));
    assert.equal(Number(small.total),336*224);
    await selectMode('strict');
  }
  assert.equal((await change(()=>control('ior').press('Home'))).ior,'1');
  const matched = await both();
  await exact(page);
  changed(glass,matched,'index of refraction');
  assert.equal((await change(()=>control('transmission').uncheck())).transmission,'off');
  assert.ok(await control('ior').isDisabled());
  const opaque = await both();
  changed(matched,opaque,'transmission');
  await change(()=>control('history').press('End'));
  assert.equal(await control('history').inputValue(),'0.95');
  assert.equal((await change(()=>control('position').press('End'))).x,'0.8');
  changed(opaque,await both(),'lens motion');
  await exact(page);
  await control('guide').selectOption('motion');
  const motion = await pixels('rust');
  assert.ok(motion.some((r,i)=>i%4===0 && r<100 && motion[i+1]>200 && motion[i+2]>180),
    'motion guide should show leftward reprojection');
  const reset = await change(()=>control('reset').click());
  assert.equal(reset.ior,initial.ior);
  assert.equal(reset.x,initial.x);
  assert.equal(reset.transmission,initial.transmission);
  assert.ok(await control('ior').isEnabled());
  assert.equal(await control('history').inputValue(),'0');
  assert.equal(await control('guide').inputValue(),'color');
  assert.deepEqual(errors,[]);
  await page.close();
  console.log('Optics, Three.js + Rust/WASM OK at '+viewport.width+'×'+viewport.height);
}

(async () => {
  const browser = await chromium.launch({
    ...(process.env.CHROME_PATH ? {executablePath:process.env.CHROME_PATH} : {}),
    args:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--no-proxy-server'],
  });
  try {
    for (const size of [{width:1024,height:740},{width:390,height:844}]) await check(browser,size);
    const page=await browser.newPage({offline:true});
    page.setDefaultTimeout(120000);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.on('console',m=>{if(m.type()==='error')errors.push(m.text())});
    await page.goto(pathToFileURL(resolve(__dirname,'../build/Optique.html')).href);
    try {
      await page.waitForFunction(()=>['ready','error'].includes(document.querySelector('#status').dataset.state));
      assert.equal(await page.locator('#status').getAttribute('data-state'),'ready',
        await page.locator('#status').textContent());
      assert.equal(await page.locator('#comparison').getAttribute('data-changed'),'0');
      assert.deepEqual(errors,[]);
      console.log('Offline file:// strict comparison OK',await page.locator('#status').getAttribute('data-execution'));
      await page.locator('#replay').click();
      await page.waitForFunction(()=>document.querySelector('#status').dataset.ior==='2.11');
      assert.equal(await page.locator('#comparison').getAttribute('data-changed'),'0');
      await page.locator('#replay-edge').click();
      await page.waitForFunction(()=>document.querySelector('#status').dataset.x==='0.8');
      assert.equal(await page.locator('#comparison').getAttribute('data-changed'),'0');
      assert.equal(await page.locator('#onLens').textContent(),'0');
      await paired(page,'raster',async()=>{
        const before=await page.locator('#status').getAttribute('data-frame');
        await page.locator('input[value="raster"]').check();
        await page.waitForFunction(previous=>{
          const {frame,state}=document.querySelector('#status').dataset;
          return Number(frame)>previous||state==='partial'||state==='error';
        },Number(before));
        const frame=await page.evaluate(()=>({...document.querySelector('#status').dataset,
          ...document.querySelector('#comparison').dataset}));
        assert.equal(frame.state,'ready',await page.locator('#status').textContent());
        return frame;
      });
      assert.deepEqual(errors,[]);
    } finally { if(errors.length)console.error(errors);await page.close(); }
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
