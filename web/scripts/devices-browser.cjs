// The trial of real devices, tried with none: Chrome's own touches (its input
// pipeline, two fingers included) and keys, and a gamepad made up, play in an
// order of their own, and the page finds the actions of the injected trace. A
// mouse is refused. A person with a device in hand does the rest.
const assert = require('node:assert/strict');
const {chromium} = require('playwright-core');
const {createServer} = require('node:http');
const {readFile} = require('node:fs/promises');
const {extname, resolve} = require('node:path');
const root = resolve(__dirname, '..');
const allowed = path => /^\/(?:examples\/devices|presentation)\/[\w.-]*$/.test(path) && !path.includes('..');
const wait = ms => new Promise(done => setTimeout(done, ms));

(async () => {
  const {judge} = await import('../examples/devices/trial.mjs');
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
    await page.evaluate(() => { window.given = []; addEventListener('trial', event => { window.given.push(event.detail); }); });
    const client = await context.newCDPSession(page), fingers = new Map();
    const touch = type => client.send('Input.dispatchTouchEvent', {type, touchPoints: [...fingers].map(([id, {x, y}]) => ({id, x, y}))});
    const place = async command => { const box = await page.locator('#zone-' + command).boundingBox(); return {x: box.x + box.width / 2, y: box.y + box.height / 2}; };
    // The points told are those still down: Chrome works out which came and which left.
    const finger = {down: async (id, command) => { fingers.set(id, await place(command)); await touch('touchStart'); await wait(45); }, up: async id => { fingers.delete(id); await touch(fingers.size ? 'touchMove' : 'touchEnd'); await wait(45); }};
    const prompt = () => page.locator('#prompt').textContent(), report = () => page.evaluate(() => window.devices.report()), state = () => page.evaluate(() => window.devices.state());
    const ended = () => page.waitForFunction(() => window.devices.state().done, null, {timeout: 5000}).catch(async error => { throw new Error('the trial did not end: ' + JSON.stringify(await state()), {cause: error}); });
    assert.equal(await prompt(), 'Touche les cinq zones dans l’ordre que tu veux, puis deux à la fois.');
    // A mouse on a zone is not a finger, and an event made by a script is not a real one.
    await page.locator('#zone-right').dispatchEvent('pointerdown', {pointerType: 'mouse', pointerId: 9, bubbles: true});
    assert.match(await page.locator('#note').textContent(), /souris/);
    assert.deepEqual((await state()).history, []);
    // Any order, any rhythm: taps, a long press, a finger that slides off its zone, two on one zone, and touches where there is nothing.
    const box = await page.locator('#pads').boundingBox(), free = {x: box.x + 6, y: box.y + 6};
    fingers.set(7, free); await touch('touchStart'); fingers.delete(7); await touch('touchEnd');
    for (const command of ['down', 'left', 'up', 'left']) { await finger.down(1, command); await finger.up(1); }
    assert.match(await prompt(), /^Il reste : droite, le centre, deux à la fois\.$/);
    await finger.down(1, 'right'); fingers.set(1, free); await touch('touchMove'); await wait(200); await finger.up(1);
    await finger.down(1, 'activate'); await finger.down(2, 'activate'); await finger.up(1); await finger.up(2);
    assert.deepEqual((await state()).left, ['together']);
    assert.equal(await page.locator('#asked').isHidden(), true);
    await finger.down(1, 'down'); await finger.down(2, 'activate'); await finger.up(2); await finger.up(1);
    await ended();
    const touched = await report();
    assert.deepEqual([touched.same, touched.history], [true, '+down -down +left -left +up -up +left -left +right -right +activate -activate +down +activate -activate -down']);
    assert.match(touched.trusted, /^(\d+)\/\1$/, 'real events only: ' + touched.trusted);
    // Read again by the reading of the tests, in Node, it is the same; and with a finger said to be elsewhere, it is not.
    assert.equal(judge(touched).same, true);
    const elsewhere = structuredClone(touched); elsewhere.record.find(entry => entry.length === 4 && entry[3] > touched.cross.cell)[3] = 10;
    assert.equal(judge(elsewhere).same, false);
    // The person says whether the square followed them. Whoever hosts the page is given the report, before and after that.
    assert.equal(await prompt(), 'Les mêmes actions que la trace.');
    await page.locator('#yes').tap(); await wait(60);
    assert.deepEqual(await page.evaluate(() => window.given.map(told => [told.followed, told.same, told.kind, told.began === window.given[0].began])), [[null, true, 'touch', true], [true, true, 'touch', true]]);
    assert.equal(JSON.parse(await page.locator('#report').textContent()).followed, true);
    // The keyboard, pressed for real too.
    await page.evaluate(() => window.devices.begin('keyboard'));
    const keys = {left: 'ArrowLeft', right: 'ArrowRight', up: 'ArrowUp', down: 'ArrowDown', activate: 'Enter'};
    for (const command of ['up', 'activate', 'right', 'down', 'left']) { await page.keyboard.press(keys[command], {delay: 40}); await wait(30); }
    await page.keyboard.down(keys.right); await wait(30); await page.keyboard.down(keys.up); await wait(30); await page.keyboard.up(keys.right); await wait(30); await page.keyboard.up(keys.up);
    await ended();
    const typed = await report();
    assert.deepEqual([typed.same, typed.history], [true, '+up -up +activate -activate +right -right +down -down +left -left +right +up -right -up']);
    // A gamepad as the browser tells of one, made up: the button that wakes it up is not played.
    await page.evaluate(() => {
      window.pad = {id: 'Made up (STANDARD GAMEPAD)', index: 0, connected: true, mapping: 'standard', buttons: Array.from({length: 17}, () => ({pressed: false, touched: false, value: 0})), axes: [.04, -.02, 0, 0]};
      navigator.getGamepads = () => [null, window.pad, null, null];
      window.pad.buttons[9].pressed = true; window.devices.begin('gamepad');
    });
    await wait(60);
    const pad = (index, pressed) => page.evaluate(([at, down]) => { window.pad.buttons[at] = {pressed: down, touched: down, value: down ? 1 : 0}; }, [index, pressed]).then(() => wait(40));
    await pad(9, false);
    const [up, down, left, right, south, other] = [12, 13, 14, 15, 0, 3];
    for (const index of [right, south, up, other, left, down]) { await pad(index, true); await pad(index, false); }
    await pad(left, true); await pad(south, true); await pad(south, false); await pad(left, false);
    assert.deepEqual((await state()).left, ['stick']);
    for (const x of [.3, .8, 1, .5, .04]) { await page.evaluate(value => { window.pad.axes[0] = value; }, x); await wait(40); }
    await ended();
    const padded = await report();
    assert.deepEqual([padded.same, padded.history, padded.pad?.mapping, padded.stick], [true, '+right -right +activate -activate +up -up +left -left +down -down +left +activate -activate -left', 'standard', 1], JSON.stringify(padded));
    assert.equal(judge(padded).same, true);
    // One whose layout the browser does not know is named, and nothing is guessed from it.
    await page.evaluate(() => { window.pad.mapping = ''; window.pad.index = 1; window.devices.begin('gamepad'); }); await wait(60);
    await pad(right, true); await pad(right, false);
    assert.deepEqual((await state()).history, []);
    assert.match(await page.locator('#note').textContent(), /Made up/);
    assert.deepEqual(errors, []);
    if (process.env.SHOT) { await page.evaluate(() => window.devices.begin('touch')); await wait(80); await page.screenshot({path: process.env.SHOT}); }
    console.log(`Devices page: OK (${browser.version()}; ${touched.trusted} touches, shortest press ${touched.shortestPressMs} ms)`);
  } finally { await browser?.close(); await new Promise(done => server.close(done)); }
})().catch(error => { console.error(error); process.exitCode = 1; });
