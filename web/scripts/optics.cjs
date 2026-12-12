const assert = require('node:assert/strict');
const {chromium} = require('playwright-core');
const {resolve, extname} = require('node:path');
const origin = 'https://optics.test';
const types = {'.html':'text/html','.js':'text/javascript','.json':'application/json',
  '.css':'text/css','.wasm':'application/wasm'};

// Exercise real module resolution, fetch, WebGL and WASM without a network or server.
async function check(browser, viewport) {
  const page = await browser.newPage({viewport});
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type()==='error') errors.push(m.text()); });
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    const allowed = /^\/(?:examples\/optics\/[\w.-]+|src\/[\w.-]+\.js|node_modules\/three\/build\/[\w.-]+\.js|build\/optics\.wasm)$/;
    if (url.origin !== origin || !allowed.test(url.pathname)) {
      errors.push(url.href);
      return route.abort();
    }
    return route.fulfill({path:resolve(__dirname, '..', '.'+url.pathname), contentType:types[extname(url.pathname)]});
  });
  const control = id => page.locator('#'+id);
  const state = () => control('status').evaluate(s => ({...s.dataset}));
  async function ready(previous = 0) {
    await page.waitForFunction(frame => {
      const {state, frame:next} = document.querySelector('#status').dataset;
      return state==='error' || Number(next)>frame;
    }, previous);
    const s = await state();
    assert.equal(s.state,'ready',[...errors,...await page.locator('.error,#status').allTextContents()].join('\n'));
    return s;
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
  assert.equal(initial.x,'0');
  assert.equal(initial.transmission,'on');
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth));
  for (const id of ['three','rust']) {
    assert.deepEqual(await control(id).evaluate(c=>[c.width,c.height]),[336,224]);
  }
  const glass = await both();
  assert.equal((await change(()=>control('ior').press('Home'))).ior,'1');
  const matched = await both();
  changed(glass,matched,'index of refraction');
  assert.equal((await change(()=>control('transmission').uncheck())).transmission,'off');
  assert.ok(await control('ior').isDisabled());
  const opaque = await both();
  changed(matched,opaque,'transmission');
  await change(()=>control('history').press('End'));
  assert.equal(await control('history').inputValue(),'0.95');
  assert.equal((await change(()=>control('position').press('End'))).x,'0.8');
  changed(opaque,await both(),'lens motion');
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
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
