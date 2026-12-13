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
const npmRun = (args, cwd) => execFileSync(npm, args, {cwd, encoding: 'utf8', timeout: 120_000});
const stage = await mkdtemp(join(tmpdir(), 'this-workbench-roundtrip-'));
const TOLERANCE = 2e-6;

function compare(expected, actual) {
  assert.deepEqual(actual.frames.map(frame => frame.receipt), expected.frames.map(frame => frame.receipt));
  let max = 0;
  for (const [a, b] of [[expected.initial, actual.initial], [expected.gate, actual.gate],
    ...expected.frames.map((frame, i) => [frame.pose, actual.frames[i].pose])]) {
    assert.equal(a.id, b.id);
    for (const key of ['position', 'rotation']) {
      assert.equal(a[key].length, b[key].length);
      for (let i = 0; i < a[key].length; i++) {
        const error = Math.abs(a[key][i] - b[key][i]);
        assert.ok(error <= TOLERANCE, key + ' differed by ' + error);
        max = Math.max(max, error);
      }
    }
  }
  return max;
}

async function visibleBallX(page) {
  const png = await page.locator('canvas').screenshot();
  return page.evaluate(async base64 => {
    const bytes = Uint8Array.from(atob(base64), char => char.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes], {type: 'image/png'}));
    try {
      const ctx = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d');
      ctx.drawImage(bitmap, 0, 0);
      const data = ctx.getImageData(0, 0, bitmap.width, bitmap.height).data;
      let count = 0, sum = 0;
      for (let p = 0; p < data.length; p += 4) {
        const [r, g, b] = [data[p], data[p+1], data[p+2]];
        if (r > 140 && b > 35 && g < r/2) {
          count++;
          sum += (p/4) % bitmap.width;
        }
      }
      return {count, x: sum / Math.max(count, 1)};
    } finally {bitmap.close();}
  }, png.toString('base64'));
}

let server, browser;
try {
  const [tarball] = JSON.parse(npmRun(['pack', '--ignore-scripts', '--json', '--pack-destination', stage], repo));
  await writeFile(join(stage, 'package.json'), '{"private":true,"type":"module"}');
  npmRun(['install', '--ignore-scripts', '--no-audit', '--no-fund',
    join(stage, tarball.filename), 'three@0.187.0'], stage);
  const pkg = resolve(stage, 'node_modules/@this-rs/3d/web/examples');
  const example = join(pkg, 'workbench-roundtrip');
  const {gateY} = await import(pathToFileURL(join(example, 'fixture.mjs')));
  const {cookExport} = await import(pathToFileURL(join(example, 'host.mjs')));
  const {playCorridor, crossed, STEPS, RESTORE_AT} = await import(pathToFileURL(join(example, 'trace.mjs')));
  const bundle = name => build({entryPoints: [join(example, name)], bundle: true,
    format: 'esm', platform: 'browser', write: false, metafile: true, logLevel: 'silent'});
  const [editor, viewer] = await Promise.all([bundle('author.mjs'), bundle('viewer.mjs')]);
  assert.ok(Object.keys(editor.metafile.inputs).some(path => path.endsWith('/node_modules/@this-rs/3d/web/src/scene-editor.js')));
  const viewerSources = Object.keys(viewer.metafile.inputs);
  assert.ok(viewerSources.some(path => path.endsWith('/node_modules/@this-rs/3d/web/src/world.js')));
  assert.ok(!viewerSources.some(path => /scene-editor|level-pack|host\.mjs/.test(path)));
  const pages = new Map([
    ['/editor', ['text/html; charset=utf-8', await readFile(join(pkg, 'scene-workbench/index.html'))]],
    ['/workbench.js', ['text/javascript; charset=utf-8', editor.outputFiles[0].contents]],
    ['/play', ['text/html; charset=utf-8', await readFile(join(pkg, 'authored-play/index.html'))]],
    ['/viewer.js', ['text/javascript; charset=utf-8', viewer.outputFiles[0].contents]],
  ]);
  server = createServer((request, response) => {
    const path = new URL(request.url, 'http://127.0.0.1').pathname;
    const value = request.method === 'GET' && pages.get(path);
    if (!value) return response.writeHead(404).end();
    response.writeHead(200, {'Content-Type': value[0], 'X-Content-Type-Options': 'nosniff'}).end(value[1]);
  });
  await new Promise((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok));
  const origin = 'http://127.0.0.1:' + server.address().port;
  assert.equal((await fetch(origin + '/level/edited.json')).status, 404, 'no unpublished candidate is served');
  browser = await chromium.launch({...(process.env.CHROME_PATH ? {executablePath: process.env.CHROME_PATH} : {}),
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-proxy-server']});
  const page = await browser.newPage({viewport: {width: 800, height: 800}, deviceScaleFactor: 1, serviceWorkers: 'block'});
  const errors = [], forbidden = [], selectedRequests = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin === origin && route.request().method() === 'GET' && pages.has(url.pathname)) {
      if (url.pathname.startsWith('/level/')) selectedRequests.push(url.pathname);
      return route.continue();
    }
    forbidden.push(url.href);
    return route.abort();
  });
  await page.goto(origin + '/editor');
  const statusText = text => page.waitForFunction(value =>
    document.querySelector('#status').textContent.includes(value), text, {timeout: 10000});
  await statusText('Ready');
  const output = page.getByRole('textbox', {name: 'Exported scene JSON'});
  const exportButton = page.getByRole('button', {name: 'Export JSON'});
  await exportButton.click();
  const controlExport = await output.inputValue();
  const bounds = await page.locator('canvas').boundingBox();
  await page.mouse.click(bounds.x + bounds.width/2, bounds.y + bounds.height/2);
  await statusText('Selected gate');
  const y = page.getByRole('spinbutton', {name: 'Y (m)'});
  assert.equal(await y.inputValue(), '1');
  await y.fill(String(gateY));
  await y.press('Enter');
  await statusText('Position applied · revision 1');
  await exportButton.click();
  const editedExport = await output.inputValue();
  const expected = JSON.parse(controlExport);
  expected.nodes.find(node => node.id === 'gate').position[1] = gateY;
  assert.deepEqual(JSON.parse(editedExport), expected, 'single edited collider-bound transform');
  const previous = join(stage, 'edited.json');
  const edited = await cookExport(previous, editedExport);
  assert.deepEqual(edited.document.scene, JSON.parse(editedExport), 'cook embeds the exact exported SceneV2 data');
  assert.equal((await cookExport(previous, editedExport)).bytes, edited.bytes, 'repeated cook is byte-identical');
  const control = await cookExport(join(stage, 'control.json'), controlExport);
  assert.deepEqual(control.document.scene, JSON.parse(controlExport));
  assert.notEqual(edited.bytes, control.bytes);

  await y.fill('1001');
  await y.press('Enter');
  await statusText('Edit rejected');
  assert.equal(await output.inputValue(), editedExport, 'rejected UI edit cannot replace the last valid export');
  const tampered = JSON.parse(editedExport);
  tampered.nodes.find(node => node.id === 'gate').id = 'unbound';
  await assert.rejects(() => cookExport(previous, JSON.stringify(tampered)), /body|node/i);
  assert.equal(await readFile(previous, 'utf8'), edited.bytes, 'failed World admission cannot replace valid pack');

  const evidence = {};
  for (const [variant, admitted] of Object.entries({control, edited})) {
    const replayAt = RESTORE_AT;
    const direct = await playCorridor(admitted.document);
    assert.equal(direct.frames.length, STEPS);
    assert.equal(crossed(direct), variant === 'edited');
    const end = direct.frames.at(-1).pose.position;
    assert.ok(variant === 'edited' ? end[0] > 1.3 : end[0] < -.3, 'expected pass or obstruction');
    assert.ok(Math.abs(direct.gate.position[1] - (variant === 'edited' ? gateY : 1)) <= TOLERANCE);
    const accepted = direct.frames.map(frame => frame.receipt);
    assert.equal(accepted.flatMap(receipt => receipt.wrenches ?? []).length, 8);
    const restored = await playCorridor(admitted.document, {accepted, restoreAt: replayAt});
    pages.set('/level/' + variant + '.json', ['application/json; charset=utf-8', JSON.stringify(admitted.document)]);
    await page.goto(origin + '/play?level=' + variant);
    const phase = label => page.waitForFunction(value =>
      document.querySelector('#status').dataset.phase === value, label, {timeout: 10000});
    await phase('ready');
    await page.getByRole('button', {name: 'Play recipe'}).click();
    await phase('played');
    const played = await page.evaluate(() => window.recipeResult);
    const playedPixels = await visibleBallX(page);
    await page.getByRole('button', {name: 'Replay accepted inputs'}).click();
    await phase('replayed');
    const replayed = await page.evaluate(() => window.recipeResult);
    const replayPixels = await visibleBallX(page);
    assert.equal(await page.locator('#status').getAttribute('data-outcome'), variant === 'edited' ? 'crossed' : 'blocked');
    assert.ok(playedPixels.count > 120 && replayPixels.count > 120, 'actual rendered ball pixel count');
    assert.ok(Math.abs(playedPixels.x - replayPixels.x) <= .2);
    evidence[variant] = {lastX: end[0], crossed: crossed(direct),
      firstEnterTick: direct.frames.find(frame => frame.receipt.sensorEvents?.some(event =>
        event.sensor === 'finish' && event.body === 'ball' && event.kind === 'enter'))?.receipt.tick ?? null,
      ballCentroidX: replayPixels.x,
      maxPoseComponentError: Math.max(compare(direct, restored), compare(direct, played), compare(direct, replayed))};
  }
  assert.ok(evidence.edited.ballCentroidX - evidence.control.ballCentroidX > 80, 'visible outcome differs');
  assert.deepEqual(selectedRequests, ['/level/control.json', '/level/edited.json']);
  assert.deepEqual(forbidden, []);
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({browser: browser.version(), steps: STEPS, restoreAt: RESTORE_AT, evidence}));
} finally {
  await browser?.close();
  if (server) await new Promise(resolve => server.close(resolve));
  await rm(stage, {recursive: true, force: true});
}
