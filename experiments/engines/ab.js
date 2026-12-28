// Probe only: the hundred figures, drawn by several variants of the programs in turn, in one page and by one clock.
import {virtualView} from '../../web/src/virtual-geometry.js';
import {createVirtualGeometry} from '../../web/src/virtual-geometry.js';
import {FIGURE, FLOOR, FOV, NEAR, lights, load} from './crowd.js';
import {aside} from './support.js';

const next = () => new Promise(requestAnimationFrame);
// What differs between the variants is only what a view asks for: the same programs, the same things.
export const variants = {bounced: {bounced: true}, reflected: {bounced: true, reflections: true}, every: {bounced: true, reflections: true, probe: 1},
  untraced: {bounced: true, reflections: true, probe: 4},
  // Probe only: ways not told apart by where they go, as before f5adef2e.
  unturned: {bounced: true, reflections: true, probe: 2}};
export async function measureAB({folder, width, height, many = 100, reps = 16, frames = 90, warm = 12, only = null, shown = true, turning = false}) {
  const canvas = Object.assign(document.createElement('canvas'), {width, height});
  document.body.replaceChildren(canvas);
  if (!shown) aside(canvas);
  const crowd = await load(folder, many);
  const adapter = await navigator.gpu.requestAdapter({powerPreference: 'high-performance'});
  const {maxStorageBufferBindingSize, maxBufferSize, maxStorageBuffersPerShaderStage} = adapter.limits;
  const timed = adapter.features.has('timestamp-query');
  const device = await adapter.requestDevice({requiredLimits: {maxStorageBufferBindingSize, maxBufferSize, maxStorageBuffersPerShaderStage}, requiredFeatures: timed ? ['timestamp-query'] : []});
  const errors = [];
  device.addEventListener('uncapturederror', event => errors.push(String(event.error.message).slice(0, 300)));
  const format = navigator.gpu.getPreferredCanvasFormat(), context = canvas.getContext('webgpu');
  context.configure({device, format, alphaMode: 'opaque'});
  const surfaces = await Promise.all(['floor.clus', 'figure.clus'].map(async file => (await fetch(folder + file)).arrayBuffer()));
  const four = v => [...v, 0], light = {sun: four(lights.sun), sunlight: four(lights.sunlight), above: four(lights.above), below: four(lights.below), behind: four(lights.above)};
  const look = share => { const a = 0.8 + 1.1 * share, far = crowd.half + 3; return {eye: [far * Math.cos(a), 1.7, far * Math.sin(a)], at: [0.2 * far * Math.cos(a), 0.9, 0.2 * far * Math.sin(a)]}; };
  const names = only ?? Object.keys(variants), own = {};
  for (const name of names) {
    const drawing = createVirtualGeometry(device, {surfaces, format, rooms: {near: 8192}});
    await drawing.ready();
    drawing.resize(width, height, 1);
    drawing.make([{baseColor: [0.35, 0.36, 0.33], roughness: 0.04}, {baseColor: FIGURE.color, roughness: FIGURE.roughness}]);
    const floor = {surface: 0, rows: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0], matter: 0}, things = crowd.figures.map(({rows}) => ({surface: 1, rows, matter: 1, bones: null}));
    own[name] = (share, time, target = null, times = null) => {
      // With `turning`, nobody moves and the sun does: every page of the shadows is drawn anew in each frame, of what stands.
      for (let k = 0; k < many; k++) things[k].bones = turning ? null : crowd.rowsOf(k, time);
      const turned = time * 0.3, [x, y, z] = lights.sun, sun = turning ? [x * Math.cos(turned) - z * Math.sin(turned), y, x * Math.sin(turned) + z * Math.cos(turned), 0] : light.sun;
      drawing.stand([floor, ...things.slice(0, many)]);
      const encoder = device.createCommandEncoder();
      const {eye, at} = look(share);
      drawing.draw(encoder, {...light, sun, ...virtualView({eye, at, fov: FOV, near: NEAR}, width, height), shadow: true, steady: !target, ...variants[name]}, target ?? context.getCurrentTexture().createView(), times);
      device.queue.submit([encoder.finish()]);
    };
    own[name].told = () => drawing.tell();
    own[name].probe = drawing.probeHard;
    for (let k = 0; k < 30; k++) { own[name](0, k / 60); await device.queue.onSubmittedWorkDone(); await next(); }
  }
  const took = async (draw, count, from) => {
    const way = [], started = performance.now();
    for (let k = 0; k < count; k++) {
      draw((from + k) / (frames * reps), (from + k) / 60);
      way.push(device.queue.onSubmittedWorkDone());
      if (way.length > 2) await way.shift();
    }
    await Promise.all(way);
    return (performance.now() - started) / count;
  };
  const times = Object.fromEntries(names.map(name => [name, []])), counted = {};
  for (let rep = 0; rep < reps; rep++) {
    for (let k = 0; k < names.length; k++) {
      // Each of them first, second and last as often as the others, and there and back.
      const name = names[(rep % 2 ? names.length - 1 - k : k + rep / 2) % names.length];
      await took(own[name], warm, rep * frames);
      times[name].push(await took(own[name], frames, rep * frames));
      if (rep === reps - 1) { const told = await own[name].told(); counted[name] = {casts: told.shadow.clusters, pages: told.shadow.pages, short: told.short, ...own[name].probe && {lit: await own[name].probe()}}; }
    }
    await next();
  }
  const passes = {};
  if (timed) for (const name of names) {
    const MOST = 64, set = device.createQuerySet({type: 'timestamp', count: 2 * MOST}), room = 16 * MOST;
    const resolve_ = device.createBuffer({size: room, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC}), back = device.createBuffer({size: room, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ});
    const sum = {};
    for (let k = 0; k < 90; k++) {
      const asked = [];
      own[name](0.3 + k / 600, k / 60, null, pass => ({querySet: set, beginningOfPassWriteIndex: 2 * asked.push(pass) - 2, endOfPassWriteIndex: 2 * asked.length - 1}));
      const encoder = device.createCommandEncoder();
      encoder.resolveQuerySet(set, 0, 2 * asked.length, resolve_, 0);
      encoder.copyBufferToBuffer(resolve_, 0, back, 0, room);
      device.queue.submit([encoder.finish()]);
      await back.mapAsync(GPUMapMode.READ);
      const at = new BigInt64Array(back.getMappedRange());
      if (k >= 30) asked.forEach((pass, i) => (sum[pass] ??= []).push(Number(at[2 * i + 1] - at[2 * i]) / 1e6));
      back.unmap();
    }
    passes[name] = Object.fromEntries(Object.entries(sum).map(([pass, list]) => [pass, +list.sort((a, b) => a - b)[list.length >> 1].toFixed(3)]));
  }
  // The same moments, without what evens one picture out with the ones before: what differs from the first variant, pixel by pixel.
  const row = Math.ceil(width * 4 / 256) * 256, screen = device.createTexture({size: [width, height], format, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC});
  const pictures = {}, differ = {};
  for (const name of names) {
    pictures[name] = [];
    for (const share of [0.15, 0.5, 0.85]) {
      for (let k = 0; k < 8; k++) own[name](share, 2 + share + k / 60, screen.createView());
      const copy = device.createBuffer({size: row * height, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ}), encoder = device.createCommandEncoder();
      encoder.copyTextureToBuffer({texture: screen}, {buffer: copy, bytesPerRow: row}, [width, height]);
      device.queue.submit([encoder.finish()]);
      await copy.mapAsync(GPUMapMode.READ);
      pictures[name].push(new Uint8Array(copy.getMappedRange().slice(0)));
      copy.destroy();
    }
    differ[name] = pictures[name].map((picture, at) => {
      const first = pictures[names[0]][at];
      let some = 0, much = 0, most = 0;
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        const i = y * row + 4 * x, d = Math.max(Math.abs(picture[i] - first[i]), Math.abs(picture[i + 1] - first[i + 1]), Math.abs(picture[i + 2] - first[i + 2]));
        if (d > 2) some++;
        if (d > 16) much++;
        most = Math.max(most, d);
      }
      return {some, much, most};
    });
  }
  return {times, counted, errors, differ, passes};
}
