// Streamed cells in a real browser: the view (Three) and the collision (the
// world) of each cell are published together, checked pixel against ray on and
// across the seams, with the cost of a tick split between the CPU and what
// WebGL does after the frame is handed over. The world this page produces is
// the one Node produces with no view at all.
const assert = require('node:assert/strict');
const {chromium} = require('playwright-core');
const {createServer} = require('node:http');
const {readFile} = require('node:fs/promises');
const {createHash} = require('node:crypto');
const {resolve} = require('node:path');
const root = resolve(__dirname, '..');
const fixture = '/test/fixtures/cell-streaming.html';
const allowed = path => path === fixture || (/^\/(?:src|support)\/[\w.-]+\.m?js$/.test(path) ||
  /^\/node_modules\/(?:three\/build|@dimforge\/rapier3d-compat\/dist)\/[\w./-]+\.m?js$/.test(path)) && !path.includes('..');

// The same journey in Node, with a view that draws nothing and never asks for a finer cell.
async function nodeJourney() {
  const {createWorld} = await import('../src/world.js');
  const {createCellPublisher} = await import('../support/cell-publication.js');
  const {SIZE, TICKS, bodyOf, route, worldSource} = await import('../support/cell-world-fixture.mjs');
  const flush = () => new Promise(done => setImmediate(done));
  const world = await createWorld(worldSource()), pending = [], due = [];
  const publisher = createCellPublisher({cellSize: SIZE, loadRadius: 1, keepRadius: 2, maxResident: 15, maxLoading: 3, bodyOf,
    prepare: cell => new Promise(done => pending.push({cell, finish: () => done({visual: null, dispose() {}})})),
    view: {show() {}, swap() {}, hide() {}}});
  try {
    for (let tick = 0; tick < TICKS; tick++) {
      const position = world.pose('walker').position;
      publisher.focus([position[0], position[2]]);
      publisher.pump(); await flush();
      for (const request of pending.splice(0)) due.push({request, at: request.cell[0] === 7 ? Infinity : tick === 0 ? 0 : tick + 12});
      if (tick === 0) for (let round = 0; round < 3; round++) {
        for (const row of due.splice(0)) row.request.finish();
        await flush(); publisher.pump(); await flush();
        for (const request of pending.splice(0)) due.push({request, at: 0});
      }
      for (const row of due.filter(row => row.at <= tick)) { due.splice(due.indexOf(row), 1); row.request.finish(); }
      await flush();
      publisher.step(world, [world.actor('walker').intent(route(tick), tick)]);
    }
    return createHash('sha256').update(JSON.stringify(world.journal())).digest('hex');
  } finally { publisher.close(); world.dispose(); }
}

async function main() {
  const server = createServer(async (req, res) => {
    const {pathname} = new URL(req.url, 'http://127.0.0.1');
    try {
      if (req.method !== 'GET' || !allowed(pathname)) throw new Error('not served');
      res.writeHead(200, {'Content-Type': pathname === fixture ? 'text/html' : 'text/javascript'}).end(await readFile(resolve(root, '.' + pathname)));
    } catch { res.writeHead(404).end(); }
  });
  await new Promise((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok));
  let browser;
  try {
    browser = await chromium.launch({...(process.env.CHROME_PATH ? {executablePath: process.env.CHROME_PATH} : {}),
      args: ['--no-proxy-server', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']});
    const origin = 'http://127.0.0.1:' + server.address().port;
    const page = await browser.newPage({serviceWorkers: 'block'}), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(origin + fixture);
    await page.waitForFunction(() => document.getElementById('result').textContent === 'ready', null, {timeout: 15000})
      .catch(error => { throw new Error('fixture did not start: ' + JSON.stringify(errors), {cause: error}); });
    const report = await page.evaluate(() => window.cellStreaming.run());
    assert.deepEqual(errors, []);
    assert.equal(report.lost, false);

    // 1. View, collision and queries agree, at every probe: cell centres, either side of every seam, corners, and no crack.
    assert.equal(report.mismatchCount, 0, 'view and collision disagree: ' + JSON.stringify(report.mismatches));
    assert.ok(report.probes > 4000 && report.seamProbes > 2000, JSON.stringify({probes: report.probes, seamProbes: report.seamProbes}));
    // 2. The walker's cell was drawn finer many times, and the world is the one Node gets with no view and no refresh.
    assert.ok(report.swaps >= 30, 'swaps: ' + report.swaps);
    assert.equal(report.journalTicks, report.ticks);
    assert.equal(report.journalDigest, await nodeJourney(), 'the journal of the page is not the journal of Node');
    // 3. Budgets held, and nothing left behind: every view made was released once, the stage is empty, and so is the GPU side.
    assert.ok(report.stats.peakResident <= 15 && report.stats.peakLoading <= 4 && report.peakOnStage <= 15, JSON.stringify(report.stats));
    assert.equal(report.stats.cancelled + report.stats.discarded >= 3, true, 'the cells that never arrived were dropped');
    assert.equal(report.emptied, 0);
    assert.equal(report.released, report.made, 'views made and released');
    assert.ok(report.gl.peak.buffers >= 18 && report.gl.peak.bufferBytes > 0);
    assert.deepEqual([report.gl.afterClose.buffers, report.gl.afterClose.vertexArrays, report.gl.afterClose.programs, report.gl.afterClose.bufferBytes], [0, 0, 0, 0],
      'WebGL objects left after closing: ' + JSON.stringify(report.gl.afterClose));
    // 4. Each cost is a number of its own.
    for (const part of ['publish', 'submit', 'finish']) assert.ok(report.cost[part].p99 >= report.cost[part].median && report.cost[part].peak < 2000, part);

    const ms = value => value.toFixed(3);
    const line = (name, c) => `${name}: median ${ms(c.median)} ms, p95 ${ms(c.p95)} ms, p99 ${ms(c.p99)} ms, peak ${ms(c.peak)} ms`;
    console.log(JSON.stringify({browser: browser.version(), renderer: report.renderer, ticks: report.ticks, probes: report.probes, seamProbes: report.seamProbes,
      swaps: report.swaps, views: report.made, peakOnStage: report.peakOnStage, stats: report.stats, glPeak: report.gl.peak, checkpointBytes: report.checkpointBytes}));
    console.log(line('CPU, publication and world step', report.cost.publish));
    console.log(line('CPU, handing the frame to WebGL', report.cost.submit));
    console.log(line('WebGL, until the frame is drawn', report.cost.finish));
    console.log('Cell streaming browser check: OK');
  } finally {
    await browser?.close();
    await new Promise(done => server.close(done));
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
