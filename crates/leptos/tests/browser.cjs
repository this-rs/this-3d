const assert = require('node:assert/strict');
const {resolve, extname} = require('node:path');
const {pathToFileURL} = require('node:url');
const {execFileSync} = require('node:child_process');
const {chromium} = require('../../../web/node_modules/playwright-core');

const root = resolve(__dirname, '../../..');
const files = /^\/(?:web\/examples\/optics\/scene\.json|web\/(?:src|node_modules\/three\/build)\/[\w.-]+\.js|web\/node_modules\/three\/examples\/jsm\/(?:[\w-]+\/)*[\w.-]+\.js|crates\/leptos\/(?:examples\/(?:scene\.html|benchmark\.js)|three(?:-optics)?\.js|target\/browser\/scene(?:\.js|_bg\.wasm)))$/;
const mime = {'.json':'application/json','.html':'text/html', '.js':'text/javascript', '.wasm':'application/wasm'};

// Compare the pixels stored by each graphics context after presentation.
async function pixels(canvas, webgl) {
  return Buffer.from(await canvas.evaluate((c, webgl) => {
    const {width:w, height:h} = c;
    if (!webgl) return Array.from(c.getContext('2d').getImageData(0,0,w,h).data);
    const gl = c.getContext('webgl2');
    const raw = new Uint8Array(w*h*4);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
    gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,raw);
    if (gl.getError() !== gl.NO_ERROR) throw Error('WebGL readback failed');
    const rgba = new Uint8Array(raw.length);
    for (let y=0; y<h; y++) rgba.set(raw.subarray(y*w*4,(y+1)*w*4),(h-1-y)*w*4);
    return Array.from(rgba);
  },webgl));
}

function identical(a,b) {
  assert.equal(a.length,b.length);
  const mismatch = a.findIndex((value,i) => value !== b[i]);
  assert.equal(mismatch, -1, 'First Rust / WebGL mismatch at RGBA byte '+mismatch);
}

async function routeFiles(page) {
  await page.route('**/*', route => {
    const {origin, pathname} = new URL(route.request().url());
    if (origin !== 'https://scene.test' || !files.test(pathname)) return route.abort();
    return route.fulfill({path: resolve(root, '.'+pathname), contentType:mime[extname(pathname)]});
  });
}

async function check(browser, strict) {
  const page = await browser.newPage({serviceWorkers:'block'});
  try {
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await routeFiles(page);
    await page.goto('https://scene.test/crates/leptos/examples/scene.html'+(strict?'':'?mode=raster'));
    const click = name => page.getByRole('button', {name, exact:true}).click();
    const counts = (n, d) => page.locator(`main[data-mounts="${n}"][data-disposals="${d}"]`).waitFor({state:'attached'});
    const canvas = page.locator('canvas');
    const original = await pixels(canvas,false);
    const center = 4*(160*60+80);
    assert.equal(original[center+3],255);
    assert.notDeepEqual(original.subarray(center,center+4),original.subarray(0,4));
    await click('Three');
    await counts(1,0);
    assert.ok(await canvas.evaluate(c => !!c.getContext('webgl2')));
    if (strict) identical(original,await pixels(canvas,true));
    const first = await canvas.elementHandle();
    await click('Resize');
    await counts(2,1);
    assert.ok(await first.evaluate(c => c.isConnected && c.width === 200));
    const resized = strict && await pixels(canvas,true);
    await click('Invalid');
    await counts(2,2);
    assert.equal(await canvas.count(), 0);
    assert.ok(await page.getByRole('status').textContent());
    await click('Reset');
    await counts(3,2);
    await click('Rust');
    await counts(3,3);
    const restored = await pixels(canvas,false);
    assert.equal(restored.length,200*120*4);
    if (strict) identical(restored,resized);
    await click('Three');
    await counts(4,3);
    if (strict) identical(restored,await pixels(canvas,true));
    await click('Repeat');
    await page.evaluate(() => new Promise(requestAnimationFrame));
    await counts(4,3);
    if (strict) {
      await page.locator('#fine').click();
      await counts(5,4);
      const fine = await pixels(canvas,true);
      assert.ok(!fine.equals(restored));
      await click('Rust');
      await counts(5,5);
      identical(fine,await pixels(canvas,false));
      const paints = await page.evaluate(async () => {
        const c = document.querySelector('canvas'), ctx = c.getContext('2d');
        const original = ctx.putImageData;
        let paints = 0;
        ctx.putImageData = function(...args) { ++paints; return original.apply(this,args); };
        const frame = () => new Promise(requestAnimationFrame);
        try {
          document.querySelector('#repeat').click();
          await frame();
          const duplicates = paints;
          for(let i=0;i<3;i++) document.querySelector('#step').click();
          await frame();
          return [duplicates, paints, c===document.querySelector('canvas')];
        } finally { ctx.putImageData = original; }
      });
      assert.deepEqual(paints,[0,1,true]);
      const moved = await pixels(canvas,false);
      assert.ok(!moved.equals(fine));
      await click('Three');
      await counts(6,5);
      identical(moved,await pixels(canvas,true));
      await page.locator('#gpu').click();
      await counts(6,6);
      const gpu = await pixels(canvas,true);
      assert.ok(gpu.some(x=>x>0));
      await canvas.evaluate(async c => {
        const gl = c.getContext('webgl2');
        const ext = gl.getExtension('WEBGL_lose_context');
        if(!ext) throw Error('Missing context loss extension');
        const event = name=>new Promise((resolve,reject)=>{
          const timeout=setTimeout(()=>reject(Error(name+' timeout')),10000);
          c.addEventListener(name,()=>{clearTimeout(timeout);resolve()},{once:true});
        });
        const lost = event('webglcontextlost');
        ext.loseContext();
        await lost;
        await new Promise(requestAnimationFrame);
        const restored = event('webglcontextrestored');
        ext.restoreContext();
        await restored;
      });
      identical(gpu,await pixels(canvas,true));
    }
    await click('Stop');
    await counts(strict?6:4,strict?6:4);
    assert.equal(await canvas.count(), 0);
    assert.deepEqual(errors, []);
    console.log(strict ? 'Leptos Rust ↔ Three, exact optical RGBA at 160×120 and 200×120'
      : 'Leptos Three raster smoke passed');
  } finally { await page.close(); }
}

async function benchmark(browser) {
  execFileSync(process.execPath,['web/scripts/leptos-offline.mjs'],{cwd:root,stdio:'inherit'});
  const page=await browser.newPage({offline:true,serviceWorkers:'block'});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  try {
    await page.goto(pathToFileURL(resolve(root,'web/build/Leptos.html')).href);
    await page.locator('main canvas').waitFor({state:'attached'});
    await page.locator('#measure').click();
    await page.waitForFunction(()=>!document.querySelector('#results').hidden &&
      !document.querySelector('#measure').disabled, null, {timeout:600000});
    const report=await page.locator('#report').innerText();
    assert.ok(!report.includes('unavailable'),report);
    const results=await page.locator('tbody tr').evaluateAll(rows=>rows.map(row=>{
      const [mode,median,max,changed]=Array.from(row.cells,cell=>cell.textContent);
      return {mode,median:+median,max:+max,changed:+changed,ms:JSON.parse(row.dataset.timings)};
    }));
    assert.equal(results.length,4);
    for(const row of results){
      console.log('Leptos 600x400 4x',row.mode,'median',row.median.toFixed(2),
        'ms, max',row.max.toFixed(2),'ms, pair delta',row.changed,'samples',row.ms.map(x=>+x.toFixed(1)));
      assert.equal(row.ms.length,8);
      assert.ok(row.ms.every(x=>Number.isFinite(x)&&x>0));
      assert.equal(row.changed,0,'Displayed pair drift in '+row.mode);
    }
    assert.deepEqual(errors,[]);
  } finally { await page.close(); }
}

async function main() {
  const browser = await chromium.launch({
    ...(process.env.CHROME_PATH ? {executablePath:process.env.CHROME_PATH} : {}),
    args: ['--no-proxy-server', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  try {
    await check(browser,true);
    await check(browser,false);
    await benchmark(browser);
  } finally { await browser.close(); }
}

main().catch(e => { console.error(e); process.exitCode = 1; });
