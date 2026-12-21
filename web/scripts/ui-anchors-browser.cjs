// UI anchors in a real browser: the description mirrored into elements gives
// the roles and names in the browser's own accessibility tree, real key
// presses and real touches move focus and activate exactly as headless, and
// every target is on screen at the size announced.
const assert = require('node:assert/strict');
const {chromium} = require('playwright-core');
const {createServer} = require('node:http');
const {readFile} = require('node:fs/promises');
const {resolve} = require('node:path');
const root = resolve(__dirname, '..');
const fixture = '/test/fixtures/ui-anchors.html';
const allowed = path => path === fixture || /^\/presentation\/(?:ui-anchors|input-actions)\.js$/.test(path);
const anchors = [
  ...[0, 1, 2].flatMap(row => [0, 1, 2].map(column => ({id: `g${row}${column}`, position: [column - 1, 1 - row, 0], label: `Cell ${row + 1}, ${column + 1}`, role: 'button'}))),
  {id: 'help', position: [2, 1, 0], label: 'How to play', role: 'link', order: 1, target: [120, 32]},
  {id: 'mute', position: [2, 0, 0], label: 'Mute sound', role: 'checkbox', order: 1},
  {id: 'score', position: [-2, 1, 0], label: 'Score: 40', role: 'status'},
  {id: 'off', position: [-2, 0, 0], label: 'Unavailable', role: 'button', disabled: true},
];

async function main() {
  // The same camera as web/test/ui-anchors.test.mjs: 50° at six metres, facing the grid.
  const {PerspectiveCamera, Matrix4} = await import('three');
  const camera = new PerspectiveCamera(50, 800 / 600, .1, 100);
  camera.position.set(0, 0, 6); camera.lookAt(0, 0, 0); camera.updateMatrixWorld(true);
  const viewProjection = new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).elements;
  const {createFocusRing, projectAnchors} = await import('../presentation/ui-anchors.js');
  const headless = createFocusRing(), rect = {left: 40, top: 20, width: 800, height: 600};
  headless.update(projectAnchors(anchors, {viewProjection, rect}));

  const server = createServer(async (req, res) => {
    const {pathname} = new URL(req.url, 'http://127.0.0.1');
    try {
      if (req.method !== 'GET' || !allowed(pathname)) throw new Error('not served');
      res.writeHead(200, {'Content-Type': pathname === fixture ? 'text/html' : 'text/javascript',
        'Content-Security-Policy': "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'unsafe-inline'; base-uri 'none'"})
        .end(await readFile(resolve(root, '.' + pathname)));
    } catch { res.writeHead(404).end(); }
  });
  await new Promise((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok));
  let browser;
  try {
    browser = await chromium.launch({...(process.env.CHROME_PATH ? {executablePath: process.env.CHROME_PATH} : {}), args: ['--no-proxy-server']});
    const origin = 'http://127.0.0.1:' + server.address().port;
    const context = await browser.newContext({viewport: {width: 900, height: 660}, hasTouch: true, serviceWorkers: 'block'});
    const page = await context.newPage(), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      return url.origin === origin && allowed(url.pathname) ? route.continue() : route.abort();
    });
    await page.goto(origin + fixture);
    await page.waitForFunction(() => document.getElementById('result').textContent === 'ready', null, {timeout: 15000})
      .catch(error => { throw new Error('fixture did not start: ' + JSON.stringify(errors), {cause: error}); });
    const description = await page.evaluate(([list, matrix]) => window.uiAnchors.show(list, matrix), [anchors, Array.from(viewProjection)]);
    assert.deepEqual(description, headless.describe(), 'the page computes the description Node computes');

    // 1. The browser's own accessibility tree carries each role and name.
    const client = await context.newCDPSession(page);
    const {nodes} = await client.send('Accessibility.getFullAXTree');
    const tree = nodes.filter(node => !node.ignored).map(node => ({role: node.role?.value, name: node.name?.value ?? '',
      disabled: node.properties?.some(property => property.name === 'disabled' && property.value.value) ?? false}));
    const has = (role, name, disabled = false) => tree.some(node => node.role === role && node.name === name && node.disabled === disabled);
    for (const item of description.focusOrder) assert.ok(has(item.role, item.label), `${item.role} "${item.label}" is in the accessibility tree`);
    assert.ok(has('status', 'Score: 40') || tree.some(node => node.role === 'status'), 'the status is announced as one');
    assert.ok(has('button', 'Unavailable', true), 'the disabled button is exposed as disabled');
    assert.equal(tree.filter(node => ['button', 'link', 'checkbox'].includes(node.role)).length, 12);

    // 2. Every target is on screen where announced, at least 24 CSS pixels a side, and on top at its centre.
    let state = await page.evaluate(() => window.uiAnchors.state());
    for (const item of description.focusOrder) {
      const [left, top, width, height] = state.boxes[item.id];
      assert.ok(Math.abs(left - item.target.left) < .02 && Math.abs(top - item.target.top) < .02 && width === item.target.width && height === item.target.height, item.id + ' box ' + JSON.stringify([state.boxes[item.id], item.target]));
      assert.ok(width >= 24 && height >= 24);
      assert.equal(await page.evaluate(([x, y]) => window.uiAnchors.topmost(x, y), [item.x, item.y]), item.id);
    }

    // 3. Real key presses, one engine tick after each event.
    const expected = [];
    const press = async code => {
      await page.keyboard.down(code);
      await page.evaluate(() => window.uiAnchors.step());
      await page.keyboard.up(code);
      await page.evaluate(() => window.uiAnchors.step());
      expected.push(...headless.apply({pressed: ['ui.' + {Tab: 'next', KeyQ: 'previous', ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down', Enter: 'activate'}[code]]}));
    };
    for (const code of ['Tab', 'Tab', 'Tab', 'ArrowRight', 'ArrowDown', 'Enter', 'KeyQ', 'ArrowUp', 'ArrowLeft', 'Enter']) await press(code);
    state = await page.evaluate(() => window.uiAnchors.state());
    assert.deepEqual(state.log, expected, 'real key events give the headless history');
    assert.equal(state.active, headless.focused, 'DOM focus is where the ring says');
    assert.ok(expected.filter(event => event.type === 'activate').length === 2 && expected.length === 9, 'three ways in, two activations, one key at an edge');

    // 4. A real touch on a target focuses and activates it; a touch between targets does nothing.
    const target = description.focusOrder.find(item => item.id === 'g21');
    await page.touchscreen.tap(target.x + 15, target.y - 15);
    expected.push(...headless.pointer({x: target.x + 15, y: target.y - 15}));
    await page.touchscreen.tap(target.x + 60, target.y + 60);
    expected.push(...headless.pointer({x: target.x + 60, y: target.y + 60}));
    state = await page.evaluate(() => window.uiAnchors.state());
    assert.deepEqual(state.log, expected);
    assert.deepEqual(state.log.slice(-2), [{type: 'focus', from: 'g02', to: 'g21', cause: 'pointer'}, {type: 'activate', id: 'g21'}]);
    assert.equal(state.log.length, 11, 'the touch between targets added nothing');
    assert.equal(state.active, 'g21');
    assert.deepEqual(errors, []);
    console.log('UI anchors browser check: OK (' + browser.version() + '; ' + description.focusOrder.length + ' targets, ' + state.log.length + ' events)');
  } finally {
    await browser?.close();
    await new Promise(done => server.close(done));
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
