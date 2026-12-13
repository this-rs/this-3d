import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {build} from 'esbuild';

const repo = fileURLToPath(new URL('../../', import.meta.url));
const options = process.argv.slice(2);
if (options.length > 1 || (options.length && !['--serve', '--test'].includes(options[0]))) {
  throw new Error('Usage: node web/scripts/scene-workbench.mjs [--serve|--test]');
}
const stage = await mkdtemp(join(tmpdir(), 'this-scene-workbench-'));
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const npmRun = (args, cwd) => execFileSync(npm, args, {cwd, encoding: 'utf8', timeout: 120_000});

async function colorCentroids(page) {
  const screenshot = await page.locator('canvas').screenshot();
  return page.evaluate(async base64 => {
    const bytes = Uint8Array.from(atob(base64), char => char.charCodeAt(0));
    const image = await createImageBitmap(new Blob([bytes], {type: 'image/png'}));
    try {
      const canvas = new OffscreenCanvas(image.width, image.height), ctx = canvas.getContext('2d');
      ctx.drawImage(image, 0, 0);
      const data = ctx.getImageData(0, 0, image.width, image.height).data;
      const stats = {magenta: {n: 0, x: 0, y: 0}, cyan: {n: 0, x: 0, y: 0}};
      for (let p = 0; p < data.length; p += 4) {
        const [r, g, b] = [data[p], data[p+1], data[p+2]];
        const bin = r > 150 && b > 35 && g < r/2 ? stats.magenta
          : b > 150 && g > 110 && r < b/2 ? stats.cyan : null;
        if (!bin) continue;
        bin.n++;
        bin.x += (p / 4) % image.width;
        bin.y += Math.floor(p / 4 / image.width);
      }
      for (const bin of Object.values(stats)) {
        bin.x /= Math.max(bin.n, 1) * image.width;
        bin.y /= Math.max(bin.n, 1) * image.height;
      }
      return stats;
    } finally {image.close();}
  }, screenshot.toString('base64'));
}

let server;
try {
  const [tarball] = JSON.parse(npmRun(['pack', '--ignore-scripts', '--json', '--pack-destination', stage], repo));
  await writeFile(join(stage, 'package.json'), '{"private":true,"type":"module"}');
  npmRun(['install', '--ignore-scripts', '--no-audit', '--no-fund',
    join(stage, tarball.filename), 'three@0.187.0'], stage);
  const pkg = resolve(stage, 'node_modules/@this-rs/3d');
  const example = join(pkg, 'web/examples/scene-workbench');
  const bundle = await build({entryPoints: [join(example, 'demo.mjs')], bundle: true,
    format: 'esm', platform: 'browser', write: false, metafile: true, logLevel: 'silent'});
  const inputs = Object.keys(bundle.metafile.inputs);
  for (const suffix of ['scene-editor.js', 'scene-v2.js', 'three.js']) {
    assert.ok(inputs.some(file => file.endsWith('/node_modules/@this-rs/3d/web/src/' + suffix)),
      'expected installed package input ' + suffix);
  }
  assert.ok(!inputs.some(file => file.includes('level-pack')), 'Node authoring code in browser bundle');
  const paths = new Map([
    ['/', ['text/html; charset=utf-8', await readFile(join(example, 'index.html'))]],
    ['/workbench.js', ['text/javascript; charset=utf-8', bundle.outputFiles[0].contents]],
  ]);
  server = createServer((request, response) => {
    const entry = request.method === 'GET' && paths.get(request.url);
    if (!entry) return response.writeHead(404).end();
    response.writeHead(200, {
      'Content-Type': entry[0], 'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src data:",
    }).end(entry[1]);
  });
  await new Promise((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok));
  const origin = 'http://127.0.0.1:' + server.address().port;
  if (options[0] !== '--test') {
    console.log('Scene placement workbench: ' + origin + '/ (Ctrl+C to stop)');
    await new Promise(resolve => {
      process.once('SIGINT', resolve);
      process.once('SIGTERM', resolve);
    });
  } else {
    const {chromium} = await import('playwright-core');
    const {validateSceneV2} = await import(pathToFileURL(join(pkg, 'web/src/scene-schema.js')));
    const browser = await chromium.launch({...(process.env.CHROME_PATH ? {executablePath: process.env.CHROME_PATH} : {}),
      args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-proxy-server']});
    const result = [];
    try {
      for (const width of [1024, 390]) {
        const page = await browser.newPage({viewport: {width, height: 800}, deviceScaleFactor: 1, serviceWorkers: 'block'});
        const errors = [], blocked = [];
        page.on('pageerror', err => errors.push(err.message));
        await page.route('**/*', route => {
          const url = new URL(route.request().url());
          if (url.origin === origin && paths.has(url.pathname) && route.request().method() === 'GET') return route.continue();
          blocked.push(url.href);
          return route.abort();
        });
        await page.goto(origin + '/');
        const status = page.getByRole('status');
        const awaitStatus = async text => page.waitForFunction(value =>
          document.querySelector('#status').textContent.includes(value), text);
        await awaitStatus('Ready');
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
        const snapshot = page.getByRole('textbox', {name: 'Exported scene JSON'});
        const exportButton = page.getByRole('button', {name: 'Export JSON'});
        const x = page.getByRole('spinbutton', {name: 'X (m)'});
        assert.equal(await snapshot.inputValue(), '');
        await exportButton.click();
        const originalText = await snapshot.inputValue();
        const original = validateSceneV2(JSON.parse(originalText));
        const first = await colorCentroids(page);
        assert.ok(first.magenta.n > 200 && first.cyan.n > 200, 'both shapes must be visible');
        const canvas = page.locator('canvas'), box = await canvas.boundingBox();
        await page.mouse.click(box.x + first.magenta.x * box.width, box.y + first.magenta.y * box.height);
        await awaitStatus('Selected magenta-ball');
        assert.equal(await x.inputValue(), '-1.4');
        await x.fill('-.25');
        await x.press('Enter');
        await awaitStatus('Position applied · revision 1');
        assert.equal(await snapshot.inputValue(), '');
        await exportButton.click();
        const editedText = await snapshot.inputValue();
        const edited = validateSceneV2(JSON.parse(editedText));
        original.nodes.find(node => node.id === 'magenta-ball').position[0] = -.25;
        assert.deepEqual(edited, original, 'only the selected authored position changes');
        const moved = await colorCentroids(page);
        assert.ok(moved.magenta.x - first.magenta.x > .15, 'real ball pixels must move');
        assert.ok(Math.abs(moved.cyan.x - first.cyan.x) < .005, 'other node stays visible at the same place');

        await x.fill('1001');
        await x.press('Enter');
        await awaitStatus('Edit rejected');
        assert.equal(await status.getAttribute('data-kind'), 'error');
        assert.equal(await snapshot.inputValue(), editedText);
        await exportButton.click();
        assert.equal(await snapshot.inputValue(), editedText, 'failed edit never alters validated snapshot');
        const rejected = await colorCentroids(page);
        assert.ok(Math.abs(rejected.magenta.x - moved.magenta.x) < .005, 'failed edit never alters visible geometry');

        await canvas.focus();
        await page.keyboard.press('Control+z');
        await awaitStatus('Undone · revision 2');
        await exportButton.click();
        assert.equal(await snapshot.inputValue(), originalText);
        const undone = await colorCentroids(page);
        assert.ok(Math.abs(undone.magenta.x - first.magenta.x) < .005);
        await page.getByRole('button', {name: 'Redo', exact: true}).click();
        await awaitStatus('Redone · revision 3');
        await exportButton.click();
        assert.equal(await snapshot.inputValue(), editedText);
        const redone = await colorCentroids(page);
        assert.ok(Math.abs(redone.magenta.x - moved.magenta.x) < .005);

        const select = page.getByRole('combobox', {name: 'Node'});
        await select.focus();
        await page.keyboard.press('End');
        await awaitStatus('Selected cyan-box');
        assert.equal(await x.inputValue(), '1.4');

        const add = page.getByRole('button', {name: 'Add primitive'});
        const remove = page.getByRole('button', {name: 'Remove selected'});
        await page.getByRole('combobox', {name: 'Primitive'}).selectOption('sphere');
        const beforeAdd = await canvas.screenshot();
        await add.focus();
        await page.keyboard.press('Enter');
        await awaitStatus('Added primitive-1 · revision 4');
        const addedPixels = await canvas.screenshot();
        assert.notDeepEqual(addedPixels, beforeAdd, 'new primitive appears in the actual canvas');
        await exportButton.click();
        const withRoot = await snapshot.inputValue();
        const root = validateSceneV2(JSON.parse(withRoot)).nodes.find(node => node.id === 'primitive-1');
        assert.deepEqual(root, {id: 'primitive-1', primitive: {kind: 'sphere', radius: .3}, position: [0,.8,0]});
        const addedBounds = await canvas.boundingBox();
        await select.selectOption('cyan-box');
        await page.mouse.click(addedBounds.x + addedBounds.width/2,
          addedBounds.y + addedBounds.height/2 - .8*addedBounds.width/6);
        await awaitStatus('Selected primitive-1');

        await page.getByRole('checkbox', {name: 'Attach to selected node'}).check();
        await page.getByRole('combobox', {name: 'Primitive'}).selectOption('box');
        await add.click();
        await awaitStatus('Added primitive-2 · revision 5');
        await exportButton.click();
        const withChild = await snapshot.inputValue();
        const child = validateSceneV2(JSON.parse(withChild)).nodes.find(node => node.id === 'primitive-2');
        assert.deepEqual(child, {id: 'primitive-2', primitive: {kind: 'box', width: .55, height: .55, depth: .55},
          position: [.7,0,0], parent: 'primitive-1'});
        const childPixels = await canvas.screenshot();
        await select.selectOption('primitive-1');
        await remove.click();
        await awaitStatus('surviving child');
        assert.equal(await status.getAttribute('data-kind'), 'error');
        assert.equal(await snapshot.inputValue(), withChild);
        assert.deepEqual(await canvas.screenshot(),childPixels,'parent refusal leaves the rendered tree intact');
        await exportButton.click();
        assert.equal(await snapshot.inputValue(),withChild);

        await select.selectOption('primitive-2');
        await remove.focus();
        await page.keyboard.press('Enter');
        await awaitStatus('Removed primitive-2 · revision 6');
        await exportButton.click();
        assert.equal(await snapshot.inputValue(),withRoot);
        await select.selectOption('primitive-1');
        await remove.click();
        await awaitStatus('Removed primitive-1 · revision 7');
        await exportButton.click();
        assert.equal(await snapshot.inputValue(),editedText);
        assert.deepEqual(await canvas.screenshot(),beforeAdd);
        await canvas.focus();
        await page.keyboard.press('Control+z');
        await awaitStatus('Undone · revision 8');
        await exportButton.click();
        assert.equal(await snapshot.inputValue(),withRoot);
        assert.deepEqual(await canvas.screenshot(),addedPixels);
        await page.getByRole('button', {name: 'Redo',exact: true}).click();
        await awaitStatus('Redone · revision 9');
        await exportButton.click();
        assert.equal(await snapshot.inputValue(),editedText);
        await add.click();
        await awaitStatus('Added primitive-3 · revision 10');
        assert.equal(await select.inputValue(),'primitive-3','generated IDs are not reused in this session');
        assert.deepEqual(errors, []);
        assert.deepEqual(blocked, []);
        result.push({width, originalX: first.magenta.x, movedX: moved.magenta.x,
          rejectedX: rejected.magenta.x, undoX: undone.magenta.x, redoX: redone.magenta.x});
        await page.close();
      }
      console.log(JSON.stringify({browser: browser.version(), result}));
    } finally {await browser.close();}
  }
} finally {
  if (server) await new Promise(resolve => server.close(resolve));
  await rm(stage, {recursive: true, force: true});
}
