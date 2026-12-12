const assert = require('node:assert/strict');
const {resolve, extname} = require('node:path');
const {chromium} = require('../../../web/node_modules/playwright-core');

const root = resolve(__dirname, '../../..');
const files = /^\/(?:web\/(?:src|node_modules\/three\/build)\/[\w.-]+\.js|crates\/leptos\/(?:examples\/scene\.html|three\.js|target\/browser\/scene(?:\.js|_bg\.wasm)))$/;
const mime = {'.html':'text/html', '.js':'text/javascript', '.wasm':'application/wasm'};

async function main() {
  const browser = await chromium.launch({
    ...(process.env.CHROME_PATH ? {executablePath:process.env.CHROME_PATH} : {}),
    args: ['--no-proxy-server', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  try {
    const page = await browser.newPage({serviceWorkers:'block'});
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.route('**/*', route => {
      const {origin, pathname} = new URL(route.request().url());
      if (origin !== 'https://scene.test' || !files.test(pathname)) return route.abort();
      return route.fulfill({path: resolve(root, '.'+pathname), contentType:mime[extname(pathname)]});
    });
    await page.goto('https://scene.test/crates/leptos/examples/scene.html');
    const click = name => page.getByRole('button', {name, exact:true}).click();
    const counts = (n, d) => page.locator(`main[data-mounts="${n}"][data-disposals="${d}"]`).waitFor({state:'attached'});
    const canvas = page.locator('canvas');
    const rust = async () => {
      const [center, corner] = await canvas.evaluate(c => {
        const ctx = c.getContext('2d');
        const pixel = (x,y) => [...ctx.getImageData(x,y,1,1).data];
        return [pixel(c.width/2,c.height/2), pixel(0,0)];
      });
      assert.equal(center[3], 255);
      assert.notDeepEqual(center, corner);
    };
    await rust();
    await click('Three');
    await counts(1,0);
    assert.ok(await canvas.evaluate(c => !!c.getContext('webgl2')));
    const first = await canvas.elementHandle();
    await click('Resize');
    await counts(2,1);
    assert.ok(await first.evaluate(c => c.isConnected && c.width === 200));
    await click('Invalid');
    await counts(2,2);
    assert.equal(await canvas.count(), 0);
    assert.ok(await page.getByRole('status').textContent());
    await click('Reset');
    await counts(3,2);
    await click('Rust');
    await counts(3,3);
    await rust();
    await click('Three');
    await counts(4,3);
    await click('Stop');
    await counts(4,4);
    assert.equal(await canvas.count(), 0);
    assert.deepEqual(errors, []);
    console.log('Leptos SceneV2 smoke passed');
  } finally { await browser.close(); }
}

main().catch(e => { console.error(e); process.exitCode = 1; });
