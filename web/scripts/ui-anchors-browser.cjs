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
const allowed = path => path === fixture || /^\/presentation\/(?:ui-anchors|ui-mirror|input-actions)\.js$/.test(path);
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
  const headless = createFocusRing({wrap: false}), rect = {left: 40, top: 20, width: 800, height: 600};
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
    assert.equal(tree.filter(node => ['button', 'link', 'checkbox'].includes(node.role) && node.name !== 'After the board').length, 12);
    // An application, and the targets in a tool bar: without either, a screen reader keeps the arrows and the letters.
    assert.ok(has('application', 'The board') && has('toolbar', ''), 'the stage is an application and the targets are in a tool bar');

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
    // The browser's own Tab comes in by the first target: one stop for the whole board.
    await page.keyboard.press('Tab');
    expected.push(...headless.choose('g00', {activate: false}));
    for (const code of ['Tab', 'Tab', 'ArrowRight', 'ArrowDown', 'Enter', 'KeyQ', 'ArrowUp', 'ArrowLeft', 'Enter']) await press(code);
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

    // 5. What does not come from a key or a pointer: the default action of an element, as assistive technology calls it.
    await page.evaluate(() => { document.getElementById('mute').click(); });
    expected.push(...headless.choose('mute'));
    // The host ticks the box, the score goes up: the elements are the same, and only what they say has changed.
    const kept = await page.evaluate(([list, matrix]) => {
      const stage = document.getElementById('stage'), before = [...stage.querySelectorAll('[id]')], made = window.uiAnchors.state().touched.length;
      window.uiAnchors.show(list, matrix);
      const after = [...stage.querySelectorAll('[id]')], {mute, score} = Object.fromEntries(after.map(element => [element.id, element]));
      return {same: before.every((element, k) => element === after[k]), touched: window.uiAnchors.state().touched.length - made, checked: mute.checked, score: score.textContent, stops: after.filter(element => element.tabIndex === 0).map(({id}) => id)};
    }, [anchors.map(anchor => anchor.id === 'mute' ? {...anchor, checked: true} : anchor.id === 'score' ? {...anchor, label: 'Score: 41'} : anchor), Array.from(viewProjection)]);
    assert.deepEqual(kept, {same: true, touched: 0, checked: true, score: 'Score: 41', stops: ['mute']});
    state = await page.evaluate(() => window.uiAnchors.state());
    assert.deepEqual([state.log, state.active], [expected, 'mute']);
    // 6. On the last target, Tab goes on through the page; Shift+Tab comes back where one was.
    await page.keyboard.press('Tab');
    assert.equal((await page.evaluate(() => window.uiAnchors.state())).active, 'after');
    await page.keyboard.press('Shift+Tab');
    assert.equal((await page.evaluate(() => window.uiAnchors.state())).active, 'mute');
    // 7. The target in focus is taken away: focus stays in the board, on the board itself.
    await page.evaluate(([list, matrix]) => window.uiAnchors.show(list, matrix), [anchors.map(anchor => anchor.id === 'mute' ? {...anchor, disabled: true} : anchor), Array.from(viewProjection)]);
    state = await page.evaluate(() => window.uiAnchors.state());
    assert.deepEqual([state.active, state.focused, state.log.at(-1)], ['stage', null, {type: 'focus', from: 'mute', to: null, cause: 'unavailable'}]);
    // 8. An aborted real touch does not move the ring, or swallow a following non-pointer focus.
    // Re-enable mute; choose a fresh target by genuine DOM focus, not a click.
    await page.evaluate(([list, matrix]) => { window.uiAnchors.show(list, matrix); document.getElementById('g00').focus(); }, [anchors, Array.from(viewProjection)]);
    const beforeCancel = await page.evaluate(() => window.uiAnchors.state());
    assert.equal(beforeCancel.active, 'g00');
    await client.send('Input.dispatchTouchEvent', {type: 'touchStart', touchPoints: [{x: target.x, y: target.y}]});
    await client.send('Input.dispatchTouchEvent', {type: 'touchCancel', touchPoints: []});
    state = await page.evaluate(() => window.uiAnchors.state());
    assert.deepEqual([state.log, state.focused, state.active], [beforeCancel.log, 'g00', 'g00'], 'cancelled touch has no choice');
    await page.evaluate(() => document.getElementById('g21').focus());
    state = await page.evaluate(() => window.uiAnchors.state());
    assert.deepEqual(state.log.slice(beforeCancel.log.length), [{type: 'focus', from: 'g00', to: 'g21', cause: 'direct'}], 'direct focus is not swallowed after a cancelled touch');
    assert.equal(state.active, 'g21');
    const beforeMouse = state.log.length, mouse = description.focusOrder.find(item => item.id === 'g00');
    await page.mouse.click(mouse.x, mouse.y);
    state = await page.evaluate(() => window.uiAnchors.state());
    assert.deepEqual(state.log.slice(beforeMouse), [{type: 'focus', from: 'g21', to: 'g00', cause: 'pointer'}, {type: 'activate', id: 'g00'}]);
    assert.equal(state.active, 'g00');
    // Dragging off a target is not a click on either target or background.
    const beforeDrag = state.log;
    await page.mouse.move(target.x, target.y);
    await page.mouse.down();
    await page.mouse.move(target.x + 60, target.y + 60);
    await page.mouse.up();
    state = await page.evaluate(() => window.uiAnchors.state());
    assert.deepEqual([state.log, state.focused, state.active], [beforeDrag, 'g00', 'g00']);
    // Positive detail and coordinates are not proof of a pointing device.
    const beforeDirect = state.log.length;
    await page.evaluate(([id, x, y]) => document.getElementById(id).dispatchEvent(new PointerEvent('click', {bubbles: true, cancelable: true, pointerType: '', detail: 1, clientX: x, clientY: y})), ['g21', mouse.x, mouse.y]);
    state = await page.evaluate(() => window.uiAnchors.state());
    assert.deepEqual(state.log.slice(beforeDirect), [{type: 'focus', from: 'g00', to: 'g21', cause: 'direct'}, {type: 'activate', id: 'g21'}], 'nonpointing positive-detail event is direct by identity');
    assert.equal(state.active, 'g21');
    // A real browser's pen event through CDP, not physical pen hardware.
    const beforePen = state.log.length;
    await client.send('Input.dispatchMouseEvent', {type: 'mousePressed', x: mouse.x, y: mouse.y, button: 'left', buttons: 1, clickCount: 1, pointerType: 'pen'});
    await client.send('Input.dispatchMouseEvent', {type: 'mouseReleased', x: mouse.x, y: mouse.y, button: 'left', buttons: 0, clickCount: 1, pointerType: 'pen'});
    state = await page.evaluate(() => window.uiAnchors.state());
    assert.deepEqual(state.log.slice(beforePen), [{type: 'focus', from: 'g21', to: 'g00', cause: 'pointer'}, {type: 'activate', id: 'g00'}]);
    assert.equal(state.active, 'g00');
    assert.deepEqual(errors, []);
    console.log('UI anchors browser check: OK (' + browser.version() + '; ' + description.focusOrder.length + ' targets, ' + state.log.length + ' events)');
  } finally {
    await browser?.close();
    await new Promise(done => server.close(done));
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
