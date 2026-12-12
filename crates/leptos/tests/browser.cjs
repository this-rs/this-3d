const assert = require('node:assert/strict');
const {resolve, extname} = require('node:path');
const {chromium} = require('../../../web/node_modules/playwright-core');

const root = resolve(__dirname, '../../..');
const files = /^\/(?:web\/(?:src|node_modules\/three\/build)\/[\w.-]+\.js|crates\/leptos\/(?:examples\/scene\.html|three(?:-optics)?\.js|target\/browser\/scene(?:\.js|_bg\.wasm)))$/;
const mime = {'.html':'text/html', '.js':'text/javascript', '.wasm':'application/wasm'};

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

async function check(browser, strict) {
  const page = await browser.newPage({serviceWorkers:'block'});
  try {
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.route('**/*', route => {
      const {origin, pathname} = new URL(route.request().url());
      if (origin !== 'https://scene.test' || !files.test(pathname)) return route.abort();
      return route.fulfill({path: resolve(root, '.'+pathname), contentType:mime[extname(pathname)]});
    });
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
    await click('Stop');
    await counts(4,4);
    assert.equal(await canvas.count(), 0);
    assert.deepEqual(errors, []);
    console.log(strict ? 'Leptos Rust ↔ Three, exact optical RGBA at 160×120 and 200×120'
      : 'Leptos Three raster smoke passed');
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
  } finally { await browser.close(); }
}

main().catch(e => { console.error(e); process.exitCode = 1; });
