import {createVirtualGeometry, virtualView} from '../../src/virtual-geometry.js';

const told = document.querySelector('#told'), canvas = document.querySelector('canvas');
const options = new URLSearchParams(location.search), folder = options.get('field') ?? './field/';
const lights = {sun: [-0.88, 0.385, -0.275, 0.00465], sunlight: [2.9, 2.55, 2.1, 0], above: [0.30, 0.38, 0.52, 0], below: [0.13, 0.11, 0.09, 0]};

/** The device, asked for all that its adapter has, and what it is called. */
async function open() {
  if (!navigator.gpu) throw new Error('This browser has no WebGPU.');
  const adapter = await navigator.gpu.requestAdapter({powerPreference: 'high-performance'});
  if (!adapter) throw new Error('This browser has no graphics processor to give.');
  const {maxStorageBufferBindingSize, maxBufferSize, maxStorageBuffersPerShaderStage} = adapter.limits;
  const timed = adapter.features.has('timestamp-query');
  const device = await adapter.requestDevice({requiredFeatures: timed ? ['timestamp-query'] : [],
    requiredLimits: {maxStorageBufferBindingSize, maxBufferSize, maxStorageBuffersPerShaderStage}});
  const {vendor, architecture, description} = adapter.info;
  return {device, timed, name: [vendor, architecture, description].filter(Boolean).join(' '),
    limits: {binding: maxStorageBufferBindingSize, buffer: maxBufferSize, storage: maxStorageBuffersPerShaderStage}, features: [...adapter.features]};
}

/** Where one is on the walk after a share of it, and where one looks. */
function step(walk, share) {
  const place = share => {
    const at = Math.min(0.99999, Math.max(0, share)) * (walk.length - 1), k = Math.floor(at), t = at - k;
    const p = i => walk[Math.min(walk.length - 1, Math.max(0, k + i))], [a, b, c, d] = [p(-1), p(0), p(1), p(2)];
    return [0, 1, 2].map(i => 0.5 * (2 * b[i] + (c[i] - a[i]) * t + (2 * a[i] - 5 * b[i] + 4 * c[i] - d[i]) * t * t + (3 * b[i] - a[i] - 3 * c[i] + d[i]) * t ** 3));
  };
  const eye = place(share), at = place(share + 0.03), k = Math.sin(share * 9) * 0.5;
  return {eye, at: [at[0] + k * (at[2] - eye[2]), eye[1] + (at[1] - eye[1]) * 0.5 - 0.15, at[2]]};
}

async function start() {
  const errors = [], began = performance.now();
  const {device, timed, name, limits, features} = await open();
  device.addEventListener('uncapturederror', event => errors.push(event.error.message));
  device.lost.then(({message}) => errors.push('lost: ' + message));
  const field = await (await fetch(folder + 'field.json')).json();
  const surfaces = await Promise.all(field.files.map(async file => (await fetch(folder + file)).arrayBuffer()));
  const loaded = performance.now(), format = navigator.gpu.getPreferredCanvasFormat();
  const drawing = createVirtualGeometry(device, {surfaces, format});
  await drawing.ready();
  drawing.stand(field.things);
  const context = canvas.getContext('webgpu');
  context.configure({device, format, alphaMode: 'opaque'});
  const size = (width, height, share = 1) => { canvas.width = width; canvas.height = height; drawing.resize(width, height, share); };
  /** One frame of a view, on a screen; `more` is what is asked of it besides. */
  function frame(view, screen, more = {}, times = null) {
    const own = {...lights, ...virtualView({...view, error: more.error ?? 1}, canvas.width, canvas.height), ...more};
    const encoder = device.createCommandEncoder();
    drawing.draw(encoder, own, screen.createView(), times);
    return encoder;
  }
  // The first frame waits for programs to be made ready: nobody is to see that.
  size(64, 36);
  const first = device.createTexture({size: [64, 36], format, usage: GPUTextureUsage.RENDER_ATTACHMENT});
  device.queue.submit([frame({eye: field.walk[0], at: field.walk[1]}, first).finish()]);
  await device.queue.onSubmittedWorkDone();
  first.destroy();
  return {device, timed, name, limits, features, field, drawing, errors, size, frame, context, format,
    walk: share => step(field.walk, share), took: {load: loaded - began, ready: performance.now() - loaded},
    bytes: surfaces.reduce((all, file) => all + file.byteLength, 0)};
}

const pause = ms => new Promise(done => setTimeout(done, ms));
const next = () => new Promise(requestAnimationFrame);

/**
 * What the walk costs: how regularly its frames come on the screen; how many the graphics processor does when none waits for a
 * screen; and what each pass takes, where that can be asked.
 */
async function measure(own, {width = 1280, height = 720, share: part = 1, seconds = 6, from: start = 0, to: end = 1, more = {}, steps = 180, shown = true, until = Infinity} = {}) {
  const {device, drawing, context, format, timed} = own;
  own.size(width, height, part);
  drawing.only(until);
  // Where one is after so many seconds, from one share of the walk to another.
  const at = time => own.walk(start + (end - start) * Math.min(1, time / seconds));
  // On the screen.
  const gaps = [], work = [];
  let from = await next(), last = from;
  for (let share = 0; shown && share < 1;) {
    const began = performance.now();
    device.queue.submit([own.frame(at(share * seconds), context.getCurrentTexture(), more).finish()]);
    work.push(performance.now() - began);
    const now = await next();
    gaps.push(now - last);
    last = now;
    share = (now - from) / 1000 / seconds;
  }
  // Without one: those of so many sixtieths of a second as fast as they are done, two on the way at any time.
  const screen = device.createTexture({size: [width, height], format, usage: GPUTextureUsage.RENDER_ATTACHMENT});
  const slots = drawing.passes.length * 2, set = timed ? device.createQuerySet({type: 'timestamp', count: slots}) : null;
  const resolved = timed ? device.createBuffer({size: 8 * slots, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC}) : null;
  const each = [], passes = Object.fromEntries(drawing.passes.map(name => [name, []])), counts = [];
  let done = Promise.resolve();
  from = performance.now();
  for (let k = 0; k < steps; k++) {
    device.queue.submit([own.frame(at(k / 60), screen, more).finish()]);
    await done;
    done = device.queue.onSubmittedWorkDone();
  }
  await done;
  const through = (performance.now() - from) / steps;
  drawing.only();
  if (until < Infinity) { screen.destroy(); return {through}; }
  for (let k = 0; k < steps; k++) {
    const times = set && (name => ({querySet: set, beginningOfPassWriteIndex: 2 * drawing.passes.indexOf(name), endOfPassWriteIndex: 2 * drawing.passes.indexOf(name) + 1}));
    const encoder = own.frame(at(k / 60), screen, more, times);
    let copy = null;
    if (set) {
      copy = device.createBuffer({size: 8 * slots, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ});
      encoder.resolveQuerySet(set, 0, slots, resolved, 0);
      encoder.copyBufferToBuffer(resolved, 0, copy, 0, 8 * slots);
    }
    const began = performance.now();
    device.queue.submit([encoder.finish()]);
    await device.queue.onSubmittedWorkDone();
    each.push(performance.now() - began);
    if (set) {
      await copy.mapAsync(GPUMapMode.READ);
      const read = new BigInt64Array(copy.getMappedRange());
      drawing.passes.forEach((name, i) => passes[name].push(Number(read[2 * i + 1] - read[2 * i]) / 1e6));
      copy.destroy();
    }
    counts.push(await drawing.tell());
  }
  screen.destroy();
  const middle = list => list.slice().sort((a, b) => a - b)[Math.floor(list.length / 2)] ?? null;
  const share = (list, p) => list.slice().sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(list.length * p))];
  const round = x => Math.round(x * 1000) / 1000;
  const mean = pick => Math.round(counts.reduce((all, count) => all + pick(count), 0) / counts.length);
  return {width, height, part, more, walk: [start, end, seconds], ...shown && {frames: gaps.length, perSecond: round(gaps.length * 1000 / gaps.reduce((a, b) => a + b, 0)),
    gap: {middle: round(middle(gaps)), p95: round(share(gaps, 0.95)), worst: round(Math.max(...gaps))}, submit: round(middle(work))},
    through: round(through), alone: {middle: round(middle(each)), p95: round(share(each, 0.95)), worst: round(Math.max(...each))},
    passes: set ? Object.fromEntries(Object.entries(passes).map(([name, list]) => [name, round(middle(list))])) : null,
    counts: {nodes: mean(c => c.nodes), clusters: mean(c => c.clusters), visible: mean(c => c.visible[0] + c.visible[1]), late: mean(c => c.visible[1]),
      triangles: mean(c => c.triangles[0] + c.triangles[1]), most: Math.max(...counts.map(c => c.triangles[0] + c.triangles[1])),
      shadow: {pages: mean(c => c.shadow.pages), clusters: mean(c => c.shadow.clusters), most: Math.max(...counts.map(c => c.shadow.pages))}, short: [...new Set(counts.flatMap(c => c.short))]}};
}

export const page = {start, measure};
globalThis.billion = page;
if (!options.has('bench')) {
  try {
    const own = await start(), {field} = own, count = n => n.toLocaleString('en');
    const fit = () => own.size(Math.round(innerWidth * devicePixelRatio), Math.round(innerHeight * devicePixelRatio));
    fit();
    addEventListener('resize', fit);
    let show = 0, shown = 0, since = performance.now(), frames = 0, words = '';
    addEventListener('keydown', event => { if ('0123'.includes(event.key)) show = Number(event.key); });
    for (;;) {
      const now = await next(), share = (now / 60_000) % 2;
      own.device.queue.submit([own.frame(own.walk(share < 1 ? share : 2 - share), own.context.getCurrentTexture(), {show, steady: !show}).finish()]);
      frames++;
      if (now - since > 1000) {
        const {triangles, visible} = await own.drawing.tell();
        shown = triangles[0] + triangles[1];
        words = `<b>${count(field.inPlace)}</b> triangles in place, ${count(field.unique)} unlike one another<br>`
          + `<b>${count(shown)}</b> drawn, in ${count(visible[0] + visible[1])} clusters<br><b>${Math.round(frames * 1000 / (now - since))}</b> frames a second<br>`
          + '<small>1: clusters, 2: triangles, 3: normals, 0: light</small>';
        told.innerHTML = words + (own.errors.length ? `<br>${own.errors[0]}` : '');
        since = await next();
        frames = 0;
      }
    }
  } catch (error) { told.textContent = String(error.message ?? error); }
}
