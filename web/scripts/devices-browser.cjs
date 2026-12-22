// The trial of real devices, tried with none: Chrome's own touches (its input
// pipeline, two fingers included) and keys play the steps, and the page finds
// the actions of the injected trace. A mouse is refused, and a wrong step is
// told. A person with a device in hand does the rest.
const assert = require('node:assert/strict');
const {chromium} = require('playwright-core');
const {createServer} = require('node:http');
const {readFile} = require('node:fs/promises');
const {extname, resolve} = require('node:path');
const root = resolve(__dirname, '..');
const allowed = path => /^\/(?:examples\/devices|presentation)\/[\w.-]*$/.test(path) && !path.includes('..');
const wait = ms => new Promise(done => setTimeout(done, ms));

(async () => {
  const {inject, STEPS} = await import('../examples/devices/trial.mjs');
  const server = createServer(async (req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname.replace(/\/$/, '/index.html');
    try { if (!allowed(pathname)) throw new Error('not served'); const bytes = await readFile(resolve(root, '.' + pathname)); res.writeHead(200, {'Content-Type': extname(pathname) === '.html' ? 'text/html' : 'text/javascript'}).end(bytes); } catch { res.writeHead(404).end(); }
  });
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  let browser;
  try {
    browser = await chromium.launch({...(process.env.CHROME_PATH ? {executablePath: process.env.CHROME_PATH} : {}), args: ['--no-proxy-server']});
    const context = await browser.newContext({viewport: {width: 390, height: 844}, hasTouch: true, isMobile: true, locale: 'fr-FR'}), page = await context.newPage(), errors = [];
    page.on('pageerror', error => errors.push(String(error)));
    await page.goto(`http://127.0.0.1:${server.address().port}/examples/devices/`);
    await page.waitForFunction(() => window.devices);
    const client = await context.newCDPSession(page), fingers = new Map();
    const touch = type => client.send('Input.dispatchTouchEvent', {type, touchPoints: [...fingers].map(([id, {x, y}]) => ({id, x, y}))});
    const place = async command => { const box = await page.locator('#zone-' + command).boundingBox(); return {x: box.x + box.width / 2, y: box.y + box.height / 2}; };
    // The points told are those still down: Chrome works out which came and which left.
    const finger = {down: async (id, command) => { fingers.set(id, await place(command)); await touch('touchStart'); await wait(45); }, up: async id => { fingers.delete(id); await touch(fingers.size ? 'touchMove' : 'touchEnd'); await wait(45); }};
    assert.equal(await page.locator('#prompt').textContent(), 'Appuie sur droite, puis relâche');
    // A mouse on the same place is not a finger.
    await page.locator('#zone-right').dispatchEvent('pointerdown', {pointerType: 'mouse', pointerId: 9, bubbles: true});
    assert.match(await page.locator('#note').textContent(), /souris/);
    for (const step of STEPS) {
      for (const [id, command] of step.entries()) await finger.down(id, command);
      // With two fingers down, the second one leaves first.
      for (const id of [...step.keys()].reverse()) await finger.up(id);
    }
    await page.waitForFunction(() => window.devices.state().done, null, {timeout: 5000}).catch(async error => { throw new Error('the trial did not end: ' + JSON.stringify(await page.evaluate(() => window.devices.state())), {cause: error}); });
    const report = await page.evaluate(() => window.devices.report()), trace = inject('touch');
    assert.deepEqual([report.same, report.history, report.focus], [true, trace.history.join(' '), trace.focus.join(' ')]);
    assert.match(report.trusted, /^(\d+)\/\1$/, 'real events only: ' + report.trusted);
    assert.equal(JSON.parse(await page.locator('#report').textContent()).same, true);
    // The keyboard, pressed for real too, and a wrong key told.
    await page.evaluate(() => window.devices.begin('keyboard'));
    const keys = {left: 'ArrowLeft', right: 'ArrowRight', up: 'ArrowUp', down: 'ArrowDown', activate: 'Enter'};
    for (const step of STEPS) { for (const command of step) { await page.keyboard.down(keys[command]); await wait(35); } for (const command of [...step].reverse()) { await page.keyboard.up(keys[command]); await wait(35); } }
    assert.equal((await page.evaluate(() => window.devices.report())).same, true, JSON.stringify(await page.evaluate(() => window.devices.state())));
    await page.evaluate(() => window.devices.begin('keyboard'));
    await page.keyboard.press('ArrowUp', {delay: 40}); await wait(60);
    const wrong = await page.evaluate(() => ({...window.devices.state(), said: document.getElementById('prompt').textContent, same: window.devices.report().same}));
    assert.deepEqual([wrong.right, wrong.done, wrong.same], [false, false, false]);
    assert.match(wrong.said, /haut.*droite/);
    // A gamepad as the browser tells of one, made up: the button that wakes it up is not a step.
    await page.evaluate(() => {
      window.pad = {id: 'Made up (STANDARD GAMEPAD)', index: 0, connected: true, mapping: 'standard', buttons: Array.from({length: 17}, () => ({pressed: false, touched: false, value: 0})), axes: [.04, -.02, 0, 0]};
      navigator.getGamepads = () => [null, window.pad, null, null];
      window.devices.begin('gamepad');
    });
    const buttons = {left: 14, right: 15, up: 12, down: 13, activate: 0};
    const pad = (index, pressed) => page.evaluate(([at, down]) => { window.pad.buttons[at] = {pressed: down, touched: down, value: down ? 1 : 0}; }, [index, pressed]).then(() => wait(40));
    await page.evaluate(() => { window.pad.buttons[0].pressed = true; window.devices.begin('gamepad'); }); await wait(60); await pad(0, false);
    for (const step of STEPS) { for (const command of step) await pad(buttons[command], true); for (const command of [...step].reverse()) await pad(buttons[command], false); }
    assert.equal(await page.evaluate(() => window.devices.state().wantsStick), true, JSON.stringify(await page.evaluate(() => window.devices.state())));
    for (const x of [.3, .8, 1, .5, .04]) { await page.evaluate(value => { window.pad.axes[0] = value; }, x); await wait(40); }
    const padded = await page.evaluate(() => window.devices.report());
    assert.deepEqual([padded.same, padded.history, padded.pad?.mapping], [true, inject('gamepad').history.join(' '), 'standard'], JSON.stringify(padded));
    // One whose layout the browser does not know is named, and nothing is guessed from it.
    await page.evaluate(() => { window.pad.mapping = ''; window.pad.index = 1; window.devices.begin('gamepad'); }); await wait(60);
    await pad(15, true); await pad(15, false);
    assert.deepEqual((await page.evaluate(() => window.devices.state())).history, []);
    assert.match(await page.locator('#note').textContent(), /Made up/);
    assert.deepEqual(errors, []);
    if (process.env.SHOT) { await page.evaluate(() => window.devices.begin('touch')); await wait(80); await page.screenshot({path: process.env.SHOT}); }
    console.log(`Devices page: OK (${browser.version()}; ${report.trusted} touches, shortest press ${report.shortestPressMs} ms)`);
  } finally { await browser?.close(); await new Promise(done => server.close(done)); }
})().catch(error => { console.error(error); process.exitCode = 1; });
