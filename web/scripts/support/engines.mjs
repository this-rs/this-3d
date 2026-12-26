// The browser engines a witness can be run in, all driven the same way: the
// real browsers of this machine, each through the driver its makers ship.
// Blink through Playwright, Gecko through geckodriver, WebKit through
// WebKitWebDriver on Linux and through safaridriver, as Safari, on a Mac. No
// page is changed for one of them.
import {spawn} from 'node:child_process';
import {accessSync, constants, readdirSync} from 'node:fs';
import {createServer} from 'node:net';
import {delimiter, join} from 'node:path';

const runnable = path => { try { accessSync(path, constants.X_OK); return path; } catch { return undefined; } };
const inPath = name => (process.env.PATH ?? '').split(delimiter).map(folder => runnable(join(folder, name))).find(Boolean);
const first = (...paths) => paths.find(path => path && runnable(path));
function miniBrowser() {
  for (const root of ['/usr/lib/x86_64-linux-gnu', '/usr/lib/aarch64-linux-gnu', '/usr/lib64', '/usr/libexec'])
    try { for (const folder of readdirSync(root).filter(name => /^webkit2?gtk-\d/.test(name)).sort()) { const path = runnable(join(root, folder, 'MiniBrowser')); if (path) return path; } } catch { /* another system */ }
  return undefined;
}
/** What there is here, by engine; undefined where it is missing. */
export function engines() {
  const mac = process.platform === 'darwin', application = name => mac ? `/Applications/${name}.app/Contents/MacOS/` : '/nowhere/';
  const firefox = first(process.env.FIREFOX_PATH, inPath('firefox'), application('Firefox') + 'firefox'), gecko = first(process.env.GECKODRIVER_PATH, process.env.GECKOWEBDRIVER && join(process.env.GECKOWEBDRIVER, 'geckodriver'), inPath('geckodriver'));
  const mini = first(process.env.WEBKIT_PATH, miniBrowser()), webkit = first(process.env.WEBKIT_DRIVER_PATH, inPath('WebKitWebDriver')), chrome = first(process.env.CHROME_PATH, inPath('google-chrome'), inPath('chromium'), application('Google Chrome') + 'Google Chrome');
  const safari = mac && runnable('/usr/bin/safaridriver');
  return {blink: chrome && {browser: chrome}, gecko: firefox && gecko && {browser: firefox, driver: gecko}, webkit: safari ? {driver: safari, safari: true} : mini && webkit && {browser: mini, driver: webkit}};
}
const freePort = () => new Promise((ok, fail) => { const server = createServer(); server.once('error', fail).listen(0, '127.0.0.1', () => { const {port} = server.address(); server.close(() => ok(port)); }); });
const wait = ms => new Promise(done => setTimeout(done, ms));

async function remote(engine, {browser, driver, safari}, {env, width, height, prefs, homemade}) {
  const port = await freePort(), child = spawn(driver, engine === 'gecko' ? ['--port', String(port), '--log', 'error'] : safari ? ['-p', String(port)] : ['--port=' + port],
    {stdio: ['ignore', 'ignore', 'pipe'], env: {...env, WEBKIT_DISABLE_SANDBOX_THIS_IS_DANGEROUS: '1'}});
  let said = '';
  child.stderr.on('data', chunk => { said = (said + chunk).slice(-4000); });
  const call = async (method, path, body) => {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, {method, ...(body ? {body: JSON.stringify(body), headers: {'Content-Type': 'application/json'}} : {})});
    const {value} = await response.json();
    if (value?.error) throw new Error(`${engine}: ${value.error}: ${value.message}`);
    return value;
  };
  try {
    for (let k = 0; ; k++) { try { if ((await call('GET', '/status')).ready !== false) break; } catch (error) { if (k > 100) throw new Error(`${engine} driver does not answer: ${said}`, {cause: error}); } await wait(100); }
    const own = engine === 'gecko'
      ? {browserName: 'firefox', 'moz:firefoxOptions': {binary: browser, args: [], prefs: {'webgl.force-enabled': true, 'gfx.x11-egl.force-enabled': true, 'services.settings.server': 'http://127.0.0.1:9/', 'browser.shell.checkDefaultBrowser': false,
          'browser.startup.homepage_override.mstone': 'ignore', 'datareporting.policy.dataSubmissionEnabled': false, 'network.proxy.type': 0, ...prefs}}}
      : safari ? {browserName: 'safari'} : {'webkitgtk:browserOptions': {binary: browser, args: ['--automation']}};
    const {sessionId, capabilities} = await call('POST', '/session', {capabilities: {alwaysMatch: homemade ? {...own, acceptInsecureCerts: true} : own}}), base = '/session/' + sessionId;
    await call('POST', base + '/timeouts', {script: 120_000, pageLoad: 60_000});
    if (width) await call('POST', base + '/window/rect', {x: 0, y: 0, width, height});
    return {engine, version: `${capabilities.browserName} ${capabilities.browserVersion}`,
      goto: url => call('POST', base + '/url', {url}),
      /** Runs a function of the page with plain arguments, awaited, and gives back what it returns. */
      async evaluate(work, ...args) {
        const result = await call('POST', base + '/execute/async', {args, script: `const done = arguments[arguments.length - 1], args = Array.prototype.slice.call(arguments, 0, -1);
          Promise.resolve().then(() => (${work})(...args)).then(value => done({value: value === undefined ? null : value}), error => done({error: String(error && error.stack || error)}));`});
        if (result.error) throw new Error(`${engine} page: ${result.error}`);
        return result.value;
      },
      title: () => call('GET', base + '/title'),
      /** Another tab in front of the page for a while, then the page again. */
      async away(ms) {
        const here = await call('GET', base + '/window'), {handle} = await call('POST', base + '/window/new', {type: 'tab'});
        await call('POST', base + '/window', {handle}); await wait(ms); await call('DELETE', base + '/window'); await call('POST', base + '/window', {handle: here});
      },
      /**
       * The mouse itself, pressed at a point of the page and let go there, or further on. A driver may lose it on a page that takes
       * long to draw: what the page never heard of is done again, and what it heard of counts, whatever it made of it.
       */
      async press([x, y], [toX, toY] = [x, y]) {
        const mouse = [{type: 'pointerMove', duration: 0, x: Math.round(x), y: Math.round(y)}, {type: 'pointerDown', button: 0}, {type: 'pointerMove', duration: 60, x: Math.round(toX), y: Math.round(toY)}, {type: 'pointerUp', button: 0}];
        for (let k = 0; k < 3; k++) {
          await this.evaluate(() => { window.pressHeard = false; addEventListener('pointerdown', () => { window.pressHeard = true; }, {capture: true, once: true}); });
          await call('POST', base + '/actions', {actions: [{type: 'pointer', id: 'mouse', parameters: {pointerType: 'mouse'}, actions: mouse}]});
          for (let i = 0; i < 50; i++) { if (await this.evaluate(() => window.pressHeard)) return; await wait(100); }
        }
        throw new Error(`${engine}: pressed three times at ${Math.round(x)}, ${Math.round(y)}, and the page heard nothing of it`);
      },
      screenshot: async () => Buffer.from(await call('GET', base + '/screenshot'), 'base64'),
      async close() { try { await call('DELETE', base); } catch { /* it may be gone already */ } finally { child.kill(); } }};
  } catch (error) { child.kill(); throw error; }
}
async function blink({browser}, {env, width = 1100, height = 800, args = [], ignore, headless, gpu, homemade}) {
  const {chromium} = await import('playwright-core');
  // Without `gpu`, a rasteriser that is the same on every machine.
  const drawing = process.env.CHROME_ARGS?.split(' ') ?? (gpu ? ['--ignore-gpu-blocklist', '--enable-gpu', ...(process.platform === 'darwin' ? ['--use-angle=metal'] : [])] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']);
  const instance = await chromium.launch({executablePath: browser, headless, env, ...(ignore ? {ignoreDefaultArgs: ignore} : {}), args: ['--no-proxy-server', ...drawing, `--window-size=${width},${height}`, ...args]});
  const context = await instance.newContext({viewport: headless ? {width, height} : null, ignoreHTTPSErrors: !!homemade}), page = await context.newPage(), errors = [];
  page.on('pageerror', error => errors.push(String(error)));
  return {engine: 'blink', version: 'chrome ' + instance.version(), goto: url => page.goto(url),
    evaluate: (work, ...args) => page.evaluate(({text, args}) => (0, eval)(`(${text})`)(...args), {text: String(work), args}),
    title: () => page.title(),
    away: async ms => { const other = await context.newPage(); await other.bringToFront(); await wait(ms); await other.close(); await page.bringToFront(); },
    press: async ([x, y], [toX, toY] = [x, y]) => { await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(toX, toY, {steps: 4}); await page.mouse.up(); }, screenshot: () => page.screenshot(), close: () => instance.close()};
}
/**
 * Opens the browser of an engine. `homemade` takes a certificate that this machine made for itself, for a page that has to be
 * served in a way that nobody could listen to. `headless` and `gpu`, the machine's own
 * instead of a software rasteriser, are for Blink alone: the others take what
 * the display offers, and on Linux have WebGL only on one, which Xvfb is.
 */
export async function openEngine(engine, {env = process.env, headless = false, ...options} = {}) {
  const found = engines()[engine];
  if (!found) throw new Error(`No ${engine} here: ${engine === 'gecko' ? 'firefox and geckodriver (FIREFOX_PATH, GECKODRIVER_PATH)' : engine === 'webkit' ? 'WebKitGTK and its driver (apt: webkit2gtk-driver), or Safari' : 'CHROME_PATH'}`);
  return engine === 'blink' ? blink(found, {env, headless, ...options}) : remote(engine, found, {env, ...options});
}
/** A display of its own, for the browsers that need one. */
export async function openDisplay({width = 1280, height = 900} = {}) {
  const server = spawn('Xvfb', ['-displayfd', '3', '-screen', '0', `${width}x${height}x24`, '-nolisten', 'tcp'], {stdio: ['ignore', 'ignore', 'ignore', 'pipe']});
  const number = await new Promise((ok, fail) => { let text = ''; server.once('error', fail); server.once('exit', code => fail(new Error('Xvfb exited: ' + code))); server.stdio[3].on('data', chunk => { text += chunk; if (text.includes('\n')) ok(text.trim()); }); });
  return {display: ':' + number, env: {...process.env, DISPLAY: ':' + number}, close: () => server.kill()};
}
