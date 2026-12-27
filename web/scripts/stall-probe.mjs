// Probe only: a walk in 4K, a quarter drawn, on the screen. Of each frame: when it came, how long the graphics processor took
// to have done it, and what each pass of it took there. Of each stall: what the browser's processes did meanwhile, from its own
// trace.
import {createReadStream, readFileSync, statSync} from 'node:fs';
import {createServer} from 'node:http';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-core';
import {engines} from './support/engines.mjs';

const root = fileURLToPath(new URL('..', import.meta.url)), field = resolve(root, 'examples/billion/field');
const types = {html: 'text/html', js: 'text/javascript', json: 'application/json'};
const server = createServer((req, res) => {
  const {pathname} = new URL(req.url, 'http://127.0.0.1');
  const path = /^\/field\/[\w.-]+$/.test(pathname) ? resolve(field, pathname.slice(7)) : /^\/(examples\/billion|src)\/[\w.-]+$/.test(pathname) ? resolve(root, '.' + pathname) : null;
  try {
    res.writeHead(200, {'Content-Type': types[path.split('.').pop()] ?? 'application/octet-stream', 'Content-Length': statSync(path).size});
    createReadStream(path).pipe(res);
  } catch { res.writeHead(404).end(); }
});
await new Promise(done => server.listen(0, '127.0.0.1', done));
const browser = await chromium.launch({executablePath: engines().blink.browser, headless: false,
  args: ['--no-proxy-server', '--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=metal', '--window-size=1340,860']});

function walk(asked) {
  return (async ({timed}) => {
    const own = window.own, {device, context, drawing} = own;
    own.size(3840, 2160, 0.5);
    drawing.stand(own.field.things);
    const next = () => new Promise(requestAnimationFrame);
    const names = drawing.passes, slots = 2 * names.length;
    const ring = timed && own.timed ? Array.from({length: 12}, () => ({set: device.createQuerySet({type: 'timestamp', count: slots}),
      resolved: device.createBuffer({size: 8 * slots, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC}),
      read: device.createBuffer({size: 8 * slots, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ}), busy: false})) : null;
    const frames = [], waits = [];
    const seconds = 6, from = await next();
    let last = from;
    for (let share = 0, k = 0; share < 1; k++) {
      const frame = {k, gap: 0, done: null, passes: null, untimed: false};
      const slot = ring?.find(slot => !slot.busy);
      const ran = [];
      const times = slot && (name => { ran.push(name); const i = names.indexOf(name); return {querySet: slot.set, beginningOfPassWriteIndex: 2 * i, endOfPassWriteIndex: 2 * i + 1}; });
      const began = performance.now();
      const encoder = own.frame(own.walk(0.3 + 0.1 * Math.min(1, share)), context.getCurrentTexture(), {steady: true}, times ?? null);
      if (slot) {
        slot.busy = true;
        encoder.resolveQuerySet(slot.set, 0, slots, slot.resolved, 0);
        encoder.copyBufferToBuffer(slot.resolved, 0, slot.read, 0, 8 * slots);
      } else frame.untimed = true;
      device.queue.submit([encoder.finish()]);
      frame.submit = performance.now() - began;
      waits.push(device.queue.onSubmittedWorkDone().then(() => { frame.done = performance.now() - began; }));
      if (slot) waits.push(slot.read.mapAsync(GPUMapMode.READ).then(() => {
        const read = new BigInt64Array(slot.read.getMappedRange()), passes = {};
        let first = null, end = null;
        for (const name of ran) {
          const i = names.indexOf(name), a = read[2 * i], b = read[2 * i + 1];
          passes[name] = Number(b - a) / 1e6;
          if (first === null || a < first) first = a;
          if (end === null || b > end) end = b;
        }
        frame.passes = passes;
        frame.first = Number(first) / 1e6;
        frame.span = Number(end - first) / 1e6;
        slot.read.unmap();
        slot.busy = false;
      }));
      performance.mark('frame:' + k);
      const now = await next();
      frame.gap = now - last;
      last = now;
      frames.push(frame);
      share = (now - from) / 1000 / seconds;
    }
    await Promise.all(waits);
    return {frames, errors: own.errors.splice(0)};
  })(asked);
}

const round = x => x === null || x === undefined ? x : Math.round(x * 10) / 10;
function shownFrame(f) {
  const passes = f.passes && Object.entries(f.passes).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([name, ms]) => `${name} ${round(ms)}`).join(', ');
  return `#${f.k} gap ${round(f.gap)} submit ${round(f.submit)} done ${round(f.done)} gpu-span ${round(f.span)}${passes ? ' [' + passes + ']' : ''}`;
}
/** What was done between two marks of the trace: by process, thread and name, how long of that span. */
function during(events, a, b) {
  const sums = new Map(), long = [];
  for (const e of events) {
    const own = Math.min(b, e.ts + e.dur) - Math.max(a, e.ts);
    if (own <= 0) continue;
    const key = `${e.process} / ${e.thread} / ${e.name}`;
    sums.set(key, (sums.get(key) ?? 0) + own);
    if (e.dur > 30_000) long.push(`${key} ${round(e.dur / 1000)} ms (starts ${round((e.ts - a) / 1000)})${e.args ? ' ' + e.args : ''}`);
  }
  return {sums: [...sums].sort((x, y) => y[1] - x[1]).slice(0, 25).map(([key, us]) => `${round(us / 1000)} ms  ${key}`), long: long.slice(0, 25)};
}
function read(trace) {
  const all = JSON.parse(trace).traceEvents;
  const processes = new Map(), threads = new Map();
  for (const e of all) {
    if (e.ph === 'M' && e.name === 'process_name') processes.set(e.pid, e.args.name);
    if (e.ph === 'M' && e.name === 'thread_name') threads.set(e.pid + ':' + e.tid, e.args.name);
  }
  const events = [], open = new Map(), marks = new Map();
  for (const e of all) {
    if (typeof e.name === 'string' && e.name.startsWith('frame:')) { marks.set(Number(e.name.slice(6)), e.ts); continue; }
    const own = {process: processes.get(e.pid) ?? e.pid, thread: threads.get(e.pid + ':' + e.tid) ?? e.tid, name: e.name, ts: e.ts};
    if (e.ph === 'X') events.push({...own, dur: e.dur ?? 0, args: (e.dur ?? 0) > 30_000 && e.args ? JSON.stringify(e.args).slice(0, 200) : ''});
    else if (e.ph === 'B') { const key = e.pid + ':' + e.tid; (open.get(key) ?? open.set(key, []).get(key)).push(own); }
    else if (e.ph === 'E') { const from = open.get(e.pid + ':' + e.tid)?.pop(); if (from) events.push({...from, dur: e.ts - from.ts, args: ''}); }
  }
  return {events, marks};
}

try {
  for (let turn = 0; turn < 6; turn++) {
    const traced = turn % 3 !== 2, timed = turn % 3 !== 1;
    const context = await browser.newContext({viewport: null}), page = await context.newPage();
    await page.goto(`http://127.0.0.1:${server.address().port}/examples/billion/index.html?bench&field=/field/`);
    await page.evaluate(async () => { while (!window.billion) await new Promise(done => setTimeout(done, 50)); window.own = await window.billion.start(); });
    for (let way = 0; way < 2; way++) {
      if (traced) await browser.startTracing(page, {categories: ['toplevel', 'gpu', 'gpu.dawn', 'disabled-by-default-gpu.dawn', 'viz', 'cc', 'blink.user_timing', 'v8', 'ipc', 'mojom', 'disabled-by-default-devtools.timeline']});
      const {frames, errors} = await page.evaluate(walk, {timed});
      const trace = traced ? await browser.stopTracing() : null;
      const gaps = frames.slice(1).map(f => f.gap), total = gaps.reduce((a, b) => a + b, 0);
      const stalls = frames.filter(f => f.k > 0 && f.gap > 80);
      console.log(`\n=== turn ${turn + 1}, way ${way + 1}${traced ? ', traced' : ''}${timed ? ', timed' : ''}: ${(gaps.length * 1000 / total).toFixed(1)} a second, ${frames.length} frames, ${gaps.filter(g => g > 25).length} late, ${stalls.length} over 80 ms, worst ${round(Math.max(...gaps))}${errors.length ? ' errors ' + errors.slice(0, 2) : ''}`);
      const late = [...frames].sort((a, b) => b.gap - a.gap).slice(0, 4);
      for (const f of late) console.log('  late: ' + shownFrame(f));
      const sorted = [...frames].filter(f => f.done !== null).map(f => f.done).sort((a, b) => a - b);
      const spans = [...frames].filter(f => f.span !== undefined).map(f => f.span).sort((a, b) => a - b);
      console.log(`  done after: middle ${round(sorted[sorted.length >> 1])}, p95 ${round(sorted[Math.floor(sorted.length * 0.95)])}; gpu span: middle ${round(spans[spans.length >> 1])}, p95 ${round(spans[Math.floor(spans.length * 0.95)])}`);
      // The two longest stalls, frame by frame around them.
      for (const stall of [...stalls].sort((a, b) => b.gap - a.gap).slice(0, 2)) {
        console.log(`  --- stall at frame ${stall.k}, ${round(stall.gap)} ms`);
        for (const f of frames.slice(Math.max(0, stall.k - 3), stall.k + 3)) console.log('    ' + shownFrame(f));
        if (trace) {
          const {events, marks} = read(trace.toString());
          // The gap of frame k lies between the marks of k and of the frame after it.
          const a = marks.get(stall.k), b = marks.get(stall.k + 1) ?? (a + stall.gap * 1000);
          if (a) {
            const told = during(events, a, b);
            console.log(`    in the trace, ${round((b - a) / 1000)} ms between the marks:`);
            for (const line of told.sums) console.log('      ' + line);
            console.log('    longer than 30 ms:');
            for (const line of told.long) console.log('      ' + line);
          }
        }
      }
    }
    await context.close();
  }
} finally { await browser.close(); server.close(); }
