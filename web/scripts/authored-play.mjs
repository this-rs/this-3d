import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {build} from 'esbuild';
import {chromium} from 'playwright-core';

const repo = fileURLToPath(new URL('../../', import.meta.url));
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const ABS_TOLERANCE = 2e-6;
const WIDTH = 320, HEIGHT = 240;
const stage = await mkdtemp(join(tmpdir(), 'this-authored-play-'));

function installed(name) {
  return resolve(stage, 'node_modules/@this-rs/3d/web/examples/authored-play', name);
}
function packedNpm(args, cwd) {
  return execFileSync(npm, args, {cwd, encoding: 'utf8', timeout: 120_000});
}
function difference(a, b) {
  assert.deepEqual(a.frames.map(frame => frame.receipt), b.frames.map(frame => frame.receipt));
  let max = 0;
  const comparePose = (left, right) => {
    assert.equal(left.id, right.id);
    for (const key of ['position', 'rotation']) {
      assert.equal(left[key].length, right[key].length);
      for (let i = 0; i < left[key].length; i++) {
        const error = Math.abs(left[key][i] - right[key][i]);
        assert.ok(error <= ABS_TOLERANCE, key + ' differed by ' + error);
        max = Math.max(max, error);
      }
    }
  };
  comparePose(a.initial, b.initial);
  a.frames.forEach(({pose}, i) => comparePose(pose, b.frames[i].pose));
  return max;
}

async function ballPixels(page) {
  // Read actual composited WebGL pixels, not projected points or a DOM label.
  const png = await page.locator('canvas').screenshot();
  return page.evaluate(async base64 => {
    const bytes = Uint8Array.from(atob(base64), char => char.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes], {type: 'image/png'}));
    try {
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const ctx = canvas.getContext('2d');
      ctx.drawImage(bitmap, 0, 0);
      const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      let count = 0, xsum = 0;
      for (let p = 0; p < data.length; p += 4) {
        const [r, g, b] = [data[p], data[p+1], data[p+2]];
        if (r > 140 && b > 35 && g < r / 2) {
          count++;
          xsum += (p / 4) % canvas.width;
        }
      }
      return {count, x: xsum / Math.max(count, 1), width: bitmap.width, height: bitmap.height};
    } finally {bitmap.close();}
  }, png.toString('base64'));
}

let browser, server;
try {
  const packed = JSON.parse(packedNpm(['pack', '--ignore-scripts', '--json', '--pack-destination', stage], repo));
  await writeFile(join(stage, 'package.json'), '{"private":true,"type":"module"}');
  packedNpm(['install', '--ignore-scripts', '--no-audit', '--no-fund',
    join(stage, packed[0].filename), 'three@0.187.0'], stage);
  const {editX, makeAdmittedLevels, selectedBrowserData} = await import(pathToFileURL(installed('host.mjs')));
  const {runRecipe, RESTORE_AT, STEPS} = await import(pathToFileURL(installed('trace.mjs')));
  const levels = await makeAdmittedLevels();
  assert.notEqual(levels.edited.fingerprint, levels.control.fingerprint);
  const bundle = await build({entryPoints: [installed('viewer.mjs')], bundle: true, format: 'esm',
    platform: 'browser', write: false, metafile: true, logLevel: 'silent'});
  const inputs = Object.keys(bundle.metafile.inputs);
  assert.ok(inputs.some(path => path.includes('/node_modules/@this-rs/3d/web/src/world.js')));
  assert.ok(!inputs.some(path => /scene-editor|level-pack|host\.mjs/.test(path)), 'Node authoring code in browser bundle');
  const pages = new Map([
    ['/', ['text/html; charset=utf-8', await readFile(installed('index.html'))]],
    ['/viewer.js', ['text/javascript; charset=utf-8', bundle.outputFiles[0].contents]],
    ...Object.entries(levels).map(([id, level]) => [
      '/level/' + id + '.json', ['application/json; charset=utf-8', JSON.stringify(selectedBrowserData(level))],
    ]),
  ]);
  server = createServer((req, res) => {
    const key = new URL(req.url, 'http://127.0.0.1').pathname;
    const value = req.method === 'GET' && pages.get(key);
    if (!value) return res.writeHead(404).end();
    res.writeHead(200, {'Content-Type': value[0], 'X-Content-Type-Options': 'nosniff'}).end(value[1]);
  });
  await new Promise((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const denied = await fetch(origin + '/web/authoring/level-pack.js');
  assert.equal(denied.status, 404);
  browser = await chromium.launch({...(process.env.CHROME_PATH ? {executablePath: process.env.CHROME_PATH} : {}),
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-proxy-server']});
  const evidence = {};
  for (const [id, level] of Object.entries(levels)) {
    const direct = await runRecipe(level);
    const accepted = direct.frames.map(frame => frame.receipt);
    assert.deepEqual(accepted.map(receipt => receipt.tick), Array.from({length: STEPS}, (_, i) => i + 1));
    assert.deepEqual(accepted.slice(0, 10).map(receipt => receipt.wrenches),
      Array.from({length: 10}, (_, i) => [{body: 'ball', atTick: i, force: [.6,0,0], torque: [0,0,0]}]));
    assert.ok(accepted.slice(10).every(receipt => receipt.wrenches === undefined));
    assert.equal(direct.initial.position[0], id === 'edited' ? editX : 0);
    const end = direct.frames.at(-1).pose.position;
    assert.ok(end[0] > direct.initial.position[0] + .1, 'accepted force moves the ball');
    assert.ok(end[1] < direct.initial.position[1] - .5, 'gravity moves the ball down');
    const restored = await runRecipe(level, {accepted, restoreAt: RESTORE_AT});
    const page = await browser.newPage({viewport: {width: 600, height: 480}, deviceScaleFactor: 1, serviceWorkers: 'block'});
    const blocked = [], errors = [], selectedRequests = [];
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin === origin && pages.has(url.pathname)) {
        if (url.pathname.startsWith('/level/')) selectedRequests.push(url.pathname);
        return route.continue();
      }
      blocked.push(url.href);
      return route.abort();
    });
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(origin + '/?level=' + id);
    const phase = async label => page.waitForFunction(value =>
      document.querySelector('#status').dataset.phase === value, label, {timeout: 10000});
    await phase('ready');
    const initialPixels = await ballPixels(page);
    await page.getByRole('button', {name: 'Play recipe'}).click();
    await phase('played');
    const played = await page.evaluate(() => window.recipeResult);
    const finalPixels = await ballPixels(page);
    await page.getByRole('button', {name: 'Replay accepted inputs'}).click();
    await phase('replayed');
    const replay = await page.evaluate(() => window.recipeResult);
    const replayPixels = await ballPixels(page);
    const error = Math.max(difference(direct, restored), difference(direct, played), difference(direct, replay));
    for (const pixels of [initialPixels, finalPixels, replayPixels]) {
      assert.equal(pixels.width, WIDTH);
      assert.equal(pixels.height, HEIGHT);
      assert.ok(pixels.count > 120, 'ball not rendered at expected size');
    }
    assert.ok(Math.abs(finalPixels.x - replayPixels.x) <= .2, 'replayed render drifted');
    assert.deepEqual(selectedRequests, ['/level/' + id + '.json']);
    assert.deepEqual(blocked, []);
    assert.deepEqual(errors, []);
    evidence[id] = {receipts: accepted.length, maxPoseComponentError: error,
      initialX: direct.initial.position[0], finalX: end[0], initialPixels, finalPixels, replayPixels};
    await page.close();
  }
  for (const phase of ['initialPixels', 'finalPixels', 'replayPixels']) {
    assert.ok(evidence.control[phase].x - evidence.edited[phase].x > 65,
      'rendered ball should be visibly farther left in edited level');
  }
  console.log(JSON.stringify({node: process.version, browser: browser.version(), restoreAt: RESTORE_AT, evidence}));
} finally {
  await browser?.close();
  if (server) await new Promise(resolve => server.close(resolve));
  await rm(stage, {recursive: true, force: true});
}
