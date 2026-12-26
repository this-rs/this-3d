const assert = require('node:assert/strict');
const {resolve, extname} = require('node:path');
const {pathToFileURL} = require('node:url');
const {execFileSync} = require('node:child_process');
const {readFileSync} = require('node:fs');
const {chromium} = require('../../../web/node_modules/playwright-core');

const root = resolve(__dirname, '../../..');
const files = /^\/(?:web\/examples\/optics\/scene\.json|web\/(?:src|presentation|node_modules\/three\/build)\/[\w.-]+\.js|web\/(?:support\/tray-recipe|examples\/film-optics\/film)\.mjs|web\/node_modules\/three\/examples\/jsm\/(?:[\w-]+\/)*[\w.-]+\.js|web\/authoring\/mesh-asset\.js|crates\/leptos\/(?:examples\/(?:(?:scene|lattice|liquid|assets)\.html|benchmark\.js)|three(?:-optics)?\.js|target\/browser\/scene(?:\.js|_bg\.wasm)))$/;
const mime = {'.json':'application/json','.html':'text/html', '.js':'text/javascript', '.mjs':'text/javascript', '.wasm':'application/wasm'};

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

async function routeFiles(page) {
  await page.route('**/*', route => {
    const {origin, pathname} = new URL(route.request().url());
    if (origin !== 'https://scene.test' || !files.test(pathname)) return route.abort();
    return route.fulfill({path: resolve(root, '.'+pathname), contentType:mime[extname(pathname)]});
  });
}

async function check(browser, strict) {
  const page = await browser.newPage({serviceWorkers:'block'});
  try {
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await routeFiles(page);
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
    await click('Repeat');
    await page.evaluate(() => new Promise(requestAnimationFrame));
    await counts(4,3);
    if (strict) {
      await page.locator('#fine').click();
      await counts(5,4);
      const fine = await pixels(canvas,true);
      assert.ok(!fine.equals(restored));
      await click('Rust');
      await counts(5,5);
      identical(fine,await pixels(canvas,false));
      const paints = await page.evaluate(async () => {
        const c = document.querySelector('canvas'), ctx = c.getContext('2d');
        const original = ctx.putImageData;
        let paints = 0;
        ctx.putImageData = function(...args) { ++paints; return original.apply(this,args); };
        const frame = () => new Promise(requestAnimationFrame);
        try {
          document.querySelector('#repeat').click();
          await frame();
          const duplicates = paints;
          for(let i=0;i<3;i++) document.querySelector('#step').click();
          await frame();
          return [duplicates, paints, c===document.querySelector('canvas')];
        } finally { ctx.putImageData = original; }
      });
      assert.deepEqual(paints,[0,1,true]);
      const moved = await pixels(canvas,false);
      assert.ok(!moved.equals(fine));
      await click('Three');
      await counts(6,5);
      identical(moved,await pixels(canvas,true));
      await page.locator('#gpu').click();
      await counts(6,6);
      const gpu = await pixels(canvas,true);
      assert.ok(gpu.some(x=>x>0));
      await canvas.evaluate(async c => {
        const gl = c.getContext('webgl2');
        const ext = gl.getExtension('WEBGL_lose_context');
        if(!ext) throw Error('Missing context loss extension');
        const event = name=>new Promise((resolve,reject)=>{
          const timeout=setTimeout(()=>reject(Error(name+' timeout')),10000);
          c.addEventListener(name,()=>{clearTimeout(timeout);resolve()},{once:true});
        });
        const lost = event('webglcontextlost');
        ext.loseContext();
        await lost;
        await new Promise(requestAnimationFrame);
        const restored = event('webglcontextrestored');
        ext.restoreContext();
        await restored;
      });
      identical(gpu,await pixels(canvas,true));
    }
    await click('Stop');
    await counts(strict?6:4,strict?6:4);
    assert.equal(await canvas.count(), 0);
    assert.deepEqual(errors, []);
    console.log(strict ? 'Leptos Rust ↔ Three, exact optical RGBA at 160×120 and 200×120'
      : 'Leptos Three raster smoke passed');
  } finally { await page.close(); }
}

// Every document of `web/examples/same-picture`, drawn from Rust by the graphics processor of this page: the picture that the
// tracer made of it, to a byte, on every pixel.
async function samePicture(browser) {
  const {hold, steps, unpack} = await import('../../../web/examples/same-picture/witness.mjs');
  const stored = name => JSON.parse(readFileSync(resolve(root, 'crates/optics/tests/fixtures/'+name), 'utf8'));
  const {width, height, unit, frames} = stored('same-picture-scenes.json'), tracer = stored('same-picture-tracer.json').frames;
  const page = await browser.newPage({serviceWorkers:'block'}), errors = [], rows = [];
  try {
    page.on('pageerror', e => errors.push(e.message));
    await routeFiles(page);
    await page.goto('https://scene.test/crates/leptos/examples/scene.html');
    await page.locator('canvas').waitFor({state:'attached'});
    await page.evaluate(async () => {
      const {OpticsView} = await import('/crates/leptos/target/browser/scene.js'), host = document.createElement('section');
      host.id = 'same'; document.body.append(host);
      let view = null;
      window.show = async (scene, width, height, samples, time, anew) => {
        if (anew) { view?.free(); view = null; }
        const json = JSON.stringify(scene);
        if (view) view.update(json, width, height, samples, time);
        else view = new OpticsView(host, json, width, height, samples, false, () => () => {}, time);
        // The view reads all that it was told in the next task.
        await new Promise(resolve => setTimeout(resolve, 0));
        if (!host.querySelector('canvas')) throw Error(host.textContent || 'No view');
      };
      window.leave = () => { view?.free(); return host.querySelectorAll('canvas').length; };
    });
    for (const [k, frame] of frames.entries()) {
      const {name, scene, rays = 1, before} = frame;
      // What shows assets is drawn by a view that has some: see `assets`.
      if (scene.nodes.some(({asset}) => asset !== undefined)) continue;
      // A view keeps the picture before, and where the nodes that leave a trail have been.
      const anew = !!before || !!scene.post?.motionBlur;
      for (const [n, step] of steps(frame).entries()) await page.evaluate(told => window.show(...told), [step.scene, width, height, rays, step.time, anew && n === 0]);
      const rgba = await pixels(page.locator('#same canvas'), true), seen = Array.from({length:3*width*height}, (_, at) => rgba[4*(at/3|0)+at%3]);
      rows.push(hold(0, unpack(tracer[k], unit), scene, seen, 'view', {width, name}));
    }
    assert.equal(await page.evaluate(() => window.leave()), 0);
    assert.deepEqual(errors, []);
    const worst = key => rows.reduce((a, b) => b[key] > a[key] ? b : a);
    console.log(`Leptos, Rust with a graphics processor ↔ the tracer: ${rows.length} scenes, ${rows.reduce((sum, row) => sum+row.pixels, 0)} pixels inside faces, ${worst('worst').worst} bytes at most (${worst('worst').frame}), ${worst('worstEdge').worstEdge} at an edge (${worst('worstEdge').frame})`);
  } finally { await page.close(); }
}

// Bodies by reference: the document has none of their points, and the tracer, its shader and Three draw them from the same bytes,
// each held to what the tracer drew outside of any page. Then a revision of one, which the document knows nothing of.
async function assets(browser) {
  const {hold, unpack} = await import('../../../web/examples/same-picture/witness.mjs');
  const stored = name => JSON.parse(readFileSync(resolve(root, 'crates/optics/tests/fixtures/'+name), 'utf8'));
  const {width, height, unit, frames, assets} = stored('same-picture-scenes.json'), tracer = stored('same-picture-tracer.json').frames, rows = [];
  const page = await browser.newPage({serviceWorkers:'block'}), errors = [];
  try {
    page.on('pageerror', e => errors.push(e.message));
    await routeFiles(page);
    await page.goto('https://scene.test/crates/leptos/examples/assets.html?witness');
    await page.waitForFunction(() => window.witness);
    const three = Number(await page.evaluate(async () => (await import('three')).REVISION)), ask = (name, ...told) => page.evaluate(([name, told]) => window.witness[name](...told), [name, told]);
    const shown = [...frames.entries()].filter(([, {scene}]) => scene.nodes.some(({asset}) => asset !== undefined));
    assert.ok(shown.length > 4, 'There are such scenes');
    await ask('open', shown[0][1].scene, width, height);
    // Without a catalogue there is nothing to draw, and that is said.
    assert.match((await ask('draw', 'rust', width, height)).status, /not admitted/);
    await ask('admit', assets);
    for (const [k, {name, scene, light = 'screen', time = 0, samples}] of shown) {
      await ask('show', scene, time);
      for (const way of ['rust', 'gpu', 'three']) {
        const {status, pixels} = await ask('draw', way, width, height, light, samples);
        assert.equal(status, '', `${name}, ${way}`);
        // The bytes of the tracer are the stored light, rounded.
        rows.push({way, ...hold(three, unpack(tracer[k], unit), scene, pixels, way === 'three' ? light : 'view', {width, name:`${name}, ${way}`})});
      }
    }
    // The first body becomes another: only its bytes have changed.
    const [k, {scene, light}] = shown[0], before = unpack(tracer[k], unit), same = {}, back = {}, next = assets.map(row => row.id === 'bust' ? {...assets.find(({id}) => id === 'painted'), id:'bust'} : row), after = {};
    await ask('show', scene);
    // At one place of each pixel, whoever draws: the figure as it is, as another, and as it is again, in the very same way.
    const ways = ['rust', 'gpu', 'three'], all = async into => { for (const way of ways) into[way] = (await ask('draw', way, width, height, light, 1)).pixels; };
    await all(same);
    await ask('ahead', next);
    assert.match((await ask('draw', 'three', width, height, light)).status, /has not decoded this revision/, 'Three draws no other revision than Rust');
    await ask('admit', next); await all(after);
    const off = (a, b, by) => a.filter((value, at) => Math.abs(value-b[at]) > by).length;
    for (const way of ways) assert.ok(off(same[way], after[way], 16) > 100, 'The revision shows, by '+way);
    assert.equal(off(after.rust, after.gpu, 1), 0, 'The revision, by the tracer and by its shader');
    // A corner that a rasteriser puts a sixteenth of a pixel away is of another face.
    assert.ok(off(after.rust, after.three, 24) < .02*after.rust.length, 'The revision, by the tracer and by Three');
    await ask('admit', assets); await all(back);
    // What was not revised is the same picture: what changed above is the figure, and not the way that it is drawn.
    for (const way of ways) assert.equal(off(same[way], back[way], 0), 0, 'Nothing else shows, by '+way);
    for (const way of ['rust', 'gpu']) hold(three, before, scene, (await ask('draw', way, width, height, light)).pixels, 'view', {width, name:'Back, '+way});
    assert.equal((await ask('close')).canvases, 0);

    // The page as it is given to people: one document, whose figure is edited.
    await page.goto('https://scene.test/crates/leptos/examples/assets.html');
    const told = page.locator('#told'), canvas = page.locator('main canvas'), picture = async () => { await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))); return canvas.evaluate(c => c.toDataURL()); };
    await told.filter({hasText:'triangles'}).waitFor();
    const first = [await told.textContent(), await picture()];
    await page.locator('[data-ears="1"]').click();
    await told.filter({hasNotText:first[0].match(/figure, (\w+)/)[1]}).waitFor();
    assert.notEqual(await picture(), first[1], 'Its ears show');
    await page.locator('[data-way="three"]').click(); await picture();
    assert.equal(await page.locator('main [role=status]').textContent(), '');
    await page.locator('[data-way="rust"]').click(); await page.locator('[data-ears="0"]').click();
    await told.filter({hasText:first[0]}).waitFor();
    assert.equal(await picture(), first[1], 'Back, the same picture');
    assert.deepEqual(errors, []);
    const worst = way => Math.max(...rows.filter(row => row.way === way).map(row => row.worst));
    console.log(`Leptos, ${assets.length} assets by reference in ${shown.length} scenes: the tracer ${worst('rust')} byte, its shader ${worst('gpu')}, Three ${worst('three')} at most inside faces`);
  } finally { await page.close(); }
}

// A figure of two hundred thousand triangles that strokes made out of one of two thousand: six assets of one catalogue, drawn by
// the three backends of a view, and by each as by the others.
async function figure(browser) {
  const {openEditor} = await import('../../../web/support/mesh-editor.mjs'), {cookFigure} = await import('../../../web/examples/detailed-figure/cook.mjs'), {alike} = await import('../../../web/examples/detailed-figure/alike.mjs');
  const {portrait} = await import('../../../web/examples/detailed-figure/stage.mjs'), [width, height] = [360, 240], {kind, edit} = await openEditor(), started = Date.now(), {near} = await cookFigure(edit, ['near']), cooked = Date.now() - started;
  const rows = near.parts.map(({bytes, sha256}, k) => ({id:'near-'+k, sha256, glb:Buffer.from(bytes).toString('base64')})), scene = portrait(rows.map(({id}) => id)), page = await browser.newPage({serviceWorkers:'block'}), errors = [];
  try {
    page.on('pageerror', e => errors.push(e.message));
    await routeFiles(page);
    await page.goto('https://scene.test/crates/leptos/examples/assets.html?witness');
    await page.waitForFunction(() => window.witness);
    const ask = (name, ...told) => page.evaluate(([name, told]) => window.witness[name](...told), [name, told]), drawn = {};
    await ask('open', scene, width, height); await ask('admit', rows);
    for (const [name, way, light] of [['rust', 'rust'], ['gpu', 'gpu'], ['traced', 'three', 'traced'], ['three', 'three', 'screen']]) {
      // One ray for each pixel, whoever draws.
      const {status, pixels} = await ask('draw', way, width, height, light, 1);
      assert.equal(status, '', name);
      drawn[name] = pixels;
    }
    assert.equal((await ask('close')).canvases, 0);
    assert.deepEqual(errors, []);
    const held = {};
    // The shadows of the last are those of a map, where something close to what shades it may be lit.
    for (const [name, most, share] of [['gpu', 1, 0], ['traced', 1, .0002], ['three', 8, .002]]) {
      const {pixels, half, most99, beyond, aside} = held[name] = alike(drawn.rust, drawn[name], width, {from:3, to:3});
      assert.ok(half <= 1 && most99 <= most && beyond <= share*pixels && aside > .05, `${name}: ${JSON.stringify(held[name])}`);
    }
    console.log(`Leptos, a figure of ${near.triangles} triangles in ${rows.length} assets, made by the ${kind} editor in ${cooked} ms, its document ${JSON.stringify(scene).length} characters: ${JSON.stringify(held)}`);
  } finally { await page.close(); }
}

// A flag that Rust steps, dresses and draws beside its JavaScript twin: the same bits, and the same picture.
async function lattice(browser) {
  const page = await browser.newPage({serviceWorkers:'block'});
  const [width, height] = [480, 300];
  try {
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await routeFiles(page);
    await page.goto('https://scene.test/crates/leptos/examples/lattice.html?witness');
    await page.waitForFunction(() => window.witness);
    // How many pixels one draws and the other does not, and how many of them are not at the edge of what is drawn.
    const apart = (a, b, reach) => {
      let other = 0, inside = 0;
      for (let y=0; y<height; y++) for (let x=0; x<width; x++) {
        const i = y*width+x;
        if (a[i] === b[i]) continue;
        other++;
        let edge = false;
        for (let v=Math.max(0,y-reach); v<=Math.min(height-1,y+reach); v++) for (let u=Math.max(0,x-reach); u<=Math.min(width-1,x+reach); u++) edge ||= a[v*width+u] !== a[i];
        if (!edge) inside++;
      }
      return {other, inside};
    };
    const counts = [];
    for (const [ticks, gust] of [[0,0],[600,0],[200,16]]) {
      const {tick, broken, positions, vertices, indices, drawn} = await page.evaluate(([ticks, gust]) => window.witness.run(ticks, gust), [ticks, gust]);
      for (const [name, [rust, js]] of Object.entries({broken, positions, vertices, indices})) {
        assert.equal(rust.length, js.length, name);
        assert.equal(rust.findIndex((value,i) => !Object.is(value,js[i])), -1, name+' at tick '+tick);
      }
      const [leptos, three, traced] = drawn, covered = [...leptos].filter(v => v === '1').length;
      assert.ok(covered > 5000, 'The flag is in view: '+covered);
      const raster = apart(leptos, three, 1), cast = apart(leptos, traced, 1);
      assert.ok(raster.other <= covered/500 && raster.inside === 0, 'Leptos ↔ Three: '+JSON.stringify(raster)+' of '+covered);
      assert.ok(cast.other <= covered/50 && cast.inside === 0, 'Leptos ↔ Rust rays: '+JSON.stringify(cast)+' of '+covered);
      counts.push({tick, torn:broken[0].length, covered, triangles:indices[0].length/3, raster:raster.other, cast:cast.other});
    }
    assert.ok(counts[2].torn > 5 && counts[2].triangles !== counts[1].triangles, 'It is torn in the end: '+JSON.stringify(counts));
    const [before, after] = await page.evaluate(() => window.witness.lose());
    assert.ok(before === after && before.includes('1'), 'Drawn again after a lost context');
    assert.equal(await page.evaluate(() => window.witness.free()), 0);
    assert.deepEqual(errors, []);
    console.log('Leptos lattice ↔ JavaScript, to the bit; ↔ Three and ↔ Rust rays, but for edges:', JSON.stringify(counts));
  } finally { await page.close(); }
}

// A film that Rust runs down a tray and hands to its view: the document its JavaScript twin writes, and one picture by the
// tracer and by Three.
async function liquid(browser) {
  const page = await browser.newPage({serviceWorkers:'block'});
  try {
    const errors = [], rows = [];
    page.on('pageerror', e => errors.push(e.message));
    await routeFiles(page);
    await page.goto('https://scene.test/crates/leptos/examples/liquid.html?witness');
    await page.waitForFunction(() => window.witness);
    for (const [k, name] of (await page.evaluate(() => window.witness.names)).entries()) {
      const {width, height, same, length, balance, status, film, ids, rust, followed, screen} = await page.evaluate(k => window.witness.run(k), k);
      assert.ok(same, `${name}: the ${length} characters of the document are its twin's`);
      assert.equal(status, '', name);
      assert.ok(Math.abs(balance[4]) < 1e-15, name+': every drop is somewhere, '+balance);
      // How far the pixels of the film, or the others, are from the tracer's, where one surface alone is around them. Where the
      // picture changes from a pixel to the next, by about as much as it changes there they may be off.
      const apart = (drawn, inside) => {
        const off = [];
        let pixels = 0, beyond = 0;
        for (let y=1; y<height-1; y++) for (let x=1; x<width-1; x++) {
          const at = y*width+x, around = [-width-1,-width,-width+1,-1,0,1,width-1,width,width+1].map(step => at+step);
          if (ids[at] === 0 || (ids[at] === film) !== inside || around.some(i => ids[i] !== ids[at])) continue;
          const far = [0,1,2].map(c => {
            const near = around.map(i => rust[3*i+c]), distance = Math.abs(drawn[3*at+c]-rust[3*at+c]);
            off.push(distance);
            return distance > 3+1.2*(Math.max(...near)-Math.min(...near));
          });
          pixels++;
          if (far.includes(true)) beyond++;
        }
        off.sort((a, b) => a-b);
        return {pixels, beyond, middle:off[off.length>>1], worst:off.at(-1)};
      };
      const row = {name, film:apart(followed, true), around:apart(followed, false), oneThickness:apart(screen, true)}, shown = JSON.stringify(row);
      assert.ok(row.film.pixels > 4000 && row.film.middle <= 1 && row.film.beyond <= row.film.pixels/500, 'The film, Rust ↔ Three: '+shown);
      assert.ok(row.around.beyond <= row.around.pixels/500, 'What is around it, Rust ↔ Three: '+shown);
      // Three's own way with clear bodies is another picture, and this tells it.
      assert.ok(row.oneThickness.beyond > row.film.pixels/2 && row.oneThickness.middle > 6, 'With one thickness: '+shown);
      rows.push(row);
    }
    const left = await page.evaluate(() => window.witness.left());
    assert.deepEqual(left, {canvases:0, mounts:2*rows.length, disposals:2*rows.length});

    // The page as it is given to people: its sliders and its buttons.
    await page.goto('https://scene.test/crates/leptos/examples/liquid.html');
    const told = page.locator('#told'), canvas = page.locator('main canvas'), settled = () => page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
    const picture = async () => { await settled(); return canvas.evaluate(c => c.toDataURL()); };
    await told.filter({hasText:'mL'}).waitFor();
    const early = [await told.textContent(), await picture()];
    await page.locator('#time').fill('160');
    const late = [await told.textContent(), await picture()];
    await page.locator('#time').fill('40');
    assert.deepEqual([await told.textContent(), await picture()], early, 'Back at the same time, the same film');
    assert.ok(late[0] !== early[0] && late[1] !== early[1], 'The film has run: '+late[0]);
    await page.locator('#three').click();
    await settled();
    assert.ok(await canvas.evaluate(c => !!c.getContext('webgl2')), 'Three draws in the same view');
    assert.equal(await page.locator('main [role=status]').textContent(), '');
    assert.deepEqual(errors, []);
    console.log('Leptos film, stepped in Rust, ↔ its twin\'s documents, to the character; Rust ↔ Three:', JSON.stringify(rows));
  } finally { await page.close(); }
}

async function benchmark(browser) {
  execFileSync(process.execPath,['web/scripts/leptos-offline.mjs'],{cwd:root,stdio:'inherit'});
  const page=await browser.newPage({offline:true,serviceWorkers:'block'});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  try {
    await page.goto(pathToFileURL(resolve(root,'web/build/Leptos.html')).href);
    await page.locator('main canvas').waitFor({state:'attached'});
    await page.locator('#measure').click();
    await page.waitForFunction(()=>!document.querySelector('#results').hidden &&
      !document.querySelector('#measure').disabled, null, {timeout:600000});
    const report=await page.locator('#report').innerText();
    assert.ok(!report.includes('unavailable'),report);
    const results=await page.locator('tbody tr').evaluateAll(rows=>rows.map(row=>{
      const [mode,median,max,changed]=Array.from(row.cells,cell=>cell.textContent);
      return {mode,median:+median,max:+max,changed:+changed,ms:JSON.parse(row.dataset.timings)};
    }));
    assert.equal(results.length,4);
    for(const row of results){
      console.log('Leptos 600x400 4x',row.mode,'median',row.median.toFixed(2),
        'ms, max',row.max.toFixed(2),'ms, pair delta',row.changed,'samples',row.ms.map(x=>+x.toFixed(1)));
      assert.equal(row.ms.length,8);
      assert.ok(row.ms.every(x=>Number.isFinite(x)&&x>0));
      // Two hosts tell the one shader where things are, each by its own arithmetic: a pixel in ten thousand may be on the other side of an edge.
      assert.ok(row.changed<=(row.mode==='Three.js · GPU (detached canvas)'?24:0),'Displayed pair drift in '+row.mode+': '+row.changed);
    }
    assert.deepEqual(errors,[]);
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
    await samePicture(browser);
    await assets(browser);
    await figure(browser);
    await lattice(browser);
    await liquid(browser);
    await benchmark(browser);
    console.log('Leptos, every document by each of its ways to draw: OK');
  } finally { await browser.close(); }
}

main().catch(e => { console.error(e); process.exitCode = 1; });
