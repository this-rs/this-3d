// The film of the tray recipe as a real browser draws it through WebGL,
// mounted by the engine's own path, against the image the Rust tracer stores
// for the same scenes: silhouette and depth of the film's top, and the
// thickness a rasteriser shows between that top and the bed. Colour is not
// compared: Three draws transmission with one thickness for the whole mesh,
// the tracer follows the true chord. No speed is measured or claimed.
const assert = require('node:assert/strict');
const {chromium} = require('playwright-core');
const {createServer} = require('node:http');
const {readFile} = require('node:fs/promises');
const {readFileSync} = require('node:fs');
const {resolve} = require('node:path');
const root = resolve(__dirname, '..');
const fixture = '/test/fixtures/render-contract.html';
const allowed = path => path === fixture || path === '/examples/render-contract/stage.mjs' ||
  /^\/(?:src\/[\w.-]+\.js|node_modules\/three\/(?:build|examples\/jsm)\/[\w./-]+\.js)$/.test(path) && !path.includes('..');
const fixtures = name => JSON.parse(readFileSync(resolve(root, '../crates/optics/tests/fixtures/' + name), 'utf8'));
const scenes = fixtures('film-reference-scenes.json'), tracer = fixtures('film-reference-tracer.json');
const {width, height, depthUnit} = tracer;
const FILM = 3, BED = 1;

// Thresholds. Depth in metres: a tenth of the thinnest film, plus what an eighth of a pixel of slope explains
// (four sub-pixel bits is all a rasteriser promises). Thickness in metres: 0.02 mm head-on; seen at a slant it
// is the difference of two renders, each free to place a surface a thirty-second of a pixel away from where it
// is, so a sixteenth of a pixel of slope is allowed on top (0.2 mm at 50°, a fifth of the thinnest film).
const DEPTH = 1e-4, SUBPIXEL = 1 / 8, THICKNESS = 2e-5, SNAP = 1 / 16, THINNEST = 1e-3;
const SILHOUETTE = 0;      // nothing but film and bed fills these frames: no pixel may change hands off an edge

function judge(frame, depth, tangent, other) {
  const report = {film: 0, bed: 0, silhouette: 0, wrongSurface: 0, depth: 0, worstDepth: 0};
  // Along the image's horizontal axis the camera-axis depth of a level surface changes by tan(incidence) per metre.
  const slope = tangent * (scenes.frames[0].scene.camera.right - scenes.frames[0].scene.camera.left) / width;
  for (let index = 0; index < width * height; index++) {
    const id = frame.ids[index], metres = frame.depth[index] * depthUnit;
    if ((depth[index] > 0) !== (id > 0)) { report.silhouette++; continue; }
    if (!id) continue;
    const x = index % width, y = (index - x) / width;
    // An edge of the film in the reference: its neighbours are not all film. There either surface may win the pixel.
    const edge = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => {
      const nx = x + dx, ny = y + dy;
      return nx >= 0 && ny >= 0 && nx < width && ny < height && frame.ids[ny * width + nx] !== id;
    });
    if (edge) continue;
    report[id === FILM ? 'film' : 'bed']++;
    const off = Math.abs(depth[index] - metres);
    // Half the thinnest film, along the view axis: a depth this far off is the other surface, not an inaccuracy.
    if (off > other) { report.wrongSurface++; continue; }
    report.worstDepth = Math.max(report.worstDepth, off);
    if (off > DEPTH + SUBPIXEL * slope) report.depth++;
  }
  return report;
}

async function main() {
  const server = createServer(async (req, res) => {
    const {pathname} = new URL(req.url, 'http://127.0.0.1');
    try {
      if (req.method !== 'GET' || !allowed(pathname)) throw new Error('not served');
      const body = await readFile(resolve(root, '.' + pathname));
      res.writeHead(200, {'Content-Type': pathname === fixture ? 'text/html' : 'text/javascript',
        'Content-Security-Policy': "default-src 'none'; script-src 'self' 'unsafe-inline'; img-src blob: data:; base-uri 'none'"}).end(body);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok));
  let browser;
  try {
    browser = await chromium.launch({...(process.env.CHROME_PATH ? {executablePath: process.env.CHROME_PATH} : {}),
      args: ['--no-proxy-server', ...(process.env.CHROME_ARGS ?? '--use-angle=swiftshader --enable-unsafe-swiftshader').split(' ')]});
    const origin = 'http://127.0.0.1:' + server.address().port;
    const page = await browser.newPage({serviceWorkers: 'block'}), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      return url.origin === origin && allowed(url.pathname) ? route.continue() : route.abort();
    });
    await page.goto(origin + fixture);
    await page.waitForFunction(() => document.getElementById('result').textContent === 'ready', null, {timeout: 15000})
      .catch(error => { throw new Error('fixture did not start: ' + JSON.stringify(errors), {cause: error}); });
    const call = (method, ...args) => page.evaluate(([name, list]) => window.renderContract[name](...list), [method, args]);

    const rows = [];
    let gpu;
    for (const [index, frame] of scenes.frames.entries()) {
      const radians = frame.incidence * Math.PI / 180, cosine = Math.cos(radians), image = tracer.frames[index];
      const bare = {...frame.scene, nodes: frame.scene.nodes.filter(node => node.id !== 'c-film')};
      const {depth} = await call('surfaces', frame.scene, width, height), {depth: under} = await call('surfaces', bare, width, height);

      // 1. Silhouette and depth of what WebGL rasterises, against the tracer.
      const other = .5 * THINNEST / cosine;
      const report = judge(image, depth, Math.tan(radians), other);
      assert.ok(report.silhouette <= SILHOUETTE, `${frame.name} silhouette: ${JSON.stringify(report)}`);
      assert.equal(report.wrongSurface, 0, `${frame.name}: every interior pixel shows the surface the tracer shows`);
      assert.equal(report.depth, 0, `${frame.name} depth: worst ${report.worstDepth} m`);
      assert.ok(report.film > 500, frame.name + ': the film fills ' + report.film + ' interior pixels');

      // 2. The thickness a rasteriser shows: from the film's top to the bed under it, along the plane's normal.
      // The bed lies 1.5 mm under the plane the film stands on.
      const thickness = [];
      for (const probe of frame.probes) {
        const at = probe.pixel[1] * width + probe.pixel[0];
        assert.equal(image.ids[at], FILM);
        const shown = (under[at] - depth[at]) * cosine - .0015;
        // Along the normal, a pixel of slope is worth pixel × tan(incidence) × cos(incidence).
        const allowed = THICKNESS + SNAP * (frame.scene.camera.right - frame.scene.camera.left) / width * Math.sin(radians);
        assert.ok(Math.abs(shown - probe.thickness) < allowed, `${frame.name}, ${probe.name}: WebGL shows ${shown} m of film where ${probe.thickness} m was simulated (allowed ${allowed})`);
        thickness.push({probe: probe.name, simulated: probe.thickness, shown});
      }
      // Without the film the same comparison fails on every film pixel: the measure sees the film.
      const without = judge(image, under, Math.tan(radians), other);
      assert.ok(without.wrongSurface + without.depth >= report.film, `${frame.name}: the bare bed is not the film (${JSON.stringify(without)})`);
      // And another incidence is another image.
      const next = judge(tracer.frames[(index + 1) % 3], depth, Math.tan(radians), other);
      assert.ok(next.silhouette + next.wrongSurface + next.depth > 500, frame.name + ' is not ' + tracer.frames[(index + 1) % 3].name);

      // 3. The engine's own mount draws the liquid: the picture changes where the film is, and only there.
      const withFilm = await call('mount', frame.scene, width, height);
      assert.equal(withFilm.lost, false);
      gpu = withFilm.renderer;
      const withoutFilm = await call('mount', bare, width, height);
      let changed = 0, elsewhere = 0;
      for (let at = 0; at < width * height; at++) {
        const moved = Math.max(...[0, 1, 2].map(k => Math.abs(withFilm.pixels[3 * at + k] - withoutFilm.pixels[3 * at + k]))) > 8;
        if (moved && image.ids[at] === FILM) changed++;
        else if (moved && image.ids[at] === BED) {
          const x = at % width, y = (at - x) / width;
          const nearFilm = [[1, 0], [-1, 0], [0, 1], [0, -1], [2, 0], [-2, 0]].some(([dx, dy]) => image.ids[(y + dy) * width + x + dx] === FILM);
          if (!nearFilm) elsewhere++;
        }
      }
      assert.ok(changed > .9 * report.film, `${frame.name}: the liquid changes ${changed} of the film's ${report.film} interior pixels`);
      assert.equal(elsewhere, 0, frame.name + ': nothing changes away from the film');
      await call('dispose');
      rows.push({frame: frame.name, ...report, thickness, liquidPixels: changed});
    }
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({browser: browser.version(), renderer: gpu, tick: scenes.tick, frames: rows}));
    console.log('Film optics browser check: OK');
  } finally {
    await browser?.close();
    await new Promise(done => server.close(done));
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
