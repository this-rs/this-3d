// Eight by eight plots of ground, each with a picture of its own on it, and somebody who walks over them.
import {aside, sorted} from './support.js';

const next = () => new Promise(requestAnimationFrame);
const unit = a => a.map(x => x / Math.hypot(...a));
export const lights = {sun: unit([0.45, 0.55, 0.5]), sunlight: [2.6, 2.4, 2.1], above: [0.5, 0.6, 0.8], below: [0.25, 0.22, 0.18]};
export const FOV = 50, NEAR = 0.05, FAR = 400;
/** Light as a screen is told of it, for whoever takes what is behind all things so; and light for those that leave out that what falls on a dull thing goes all ways. */
export const shown = light => light.map(x => x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055), over = light => light.map(x => x / Math.PI);

/** The same mesh for all, and where each plot stands. */
async function load(folder, many) {
  const plot = await (await fetch(folder + 'plot.json')).json(), data = await (await fetch(folder + 'plot.bin')).arrayBuffer(), {vertices, triangles, wide} = plot;
  // They lie over one another by a hair: along a border that two of them have, each is told with vertices of its own.
  const across = Math.ceil(Math.sqrt(many)), place = k => (k - (across - 1) / 2) * (wide - 0.01), places = Array.from({length: many}, (_, k) => [place(k % across), 0, place(Math.floor(k / across))]);
  return {...plot, folder, places, across, positions: new Float32Array(data, 0, 3 * vertices), normals: new Float32Array(data, 12 * vertices, 3 * vertices), uvs: new Float32Array(data, 24 * vertices, 2 * vertices),
    indices: new Uint32Array(data, 32 * vertices, 3 * triangles)};
}
/** How many bytes of textures there are, and of the buffers of WebGPU, by what a page asks its graphics processor for. */
export function counted() {
  const each = {rgba8unorm: 4, 'rgba8unorm-srgb': 4, bgra8unorm: 4, 'bgra8unorm-srgb': 4, r8unorm: 1, rg8unorm: 2, 'bc7-rgba-unorm-srgb': 1, 'bc5-rg-unorm': 1, 'bc4-r-unorm': 0.5};
  let bytes = 0;
  const all = (wide, high, layers, levels, of) => { let sum = 0; for (let k = 0; k < levels; k++) sum += Math.max(1, wide >> k) * Math.max(1, high >> k) * layers * of; return sum; };
  if (globalThis.GPUDevice) {
    const make = GPUDevice.prototype.createTexture, room = GPUDevice.prototype.createBuffer;
    GPUDevice.prototype.createBuffer = function (told) {
      const own = room.call(this, told), {size} = own, end = own.destroy;
      bytes += size;
      own.destroy = function () { bytes -= size; own.destroy = end; return end.call(own); };
      return own;
    };
    GPUDevice.prototype.createTexture = function (told) {
      const own = make.call(this, told), size = all(own.width, own.height, own.depthOrArrayLayers, own.mipLevelCount, each[told.format] ?? 0), end = own.destroy;
      bytes += size;
      own.destroy = function () { bytes -= size; own.destroy = end; return end.call(own); };
      return own;
    };
  }
  const gl = WebGL2RenderingContext.prototype, sizes = new WeakMap(), {texStorage2D, texImage2D, generateMipmap, deleteTexture} = gl;
  const bound = (context, target) => context.getParameter(target === context.TEXTURE_2D ? context.TEXTURE_BINDING_2D : context.TEXTURE_BINDING_CUBE_MAP), of = format => ({0x8058: 4, 0x8c43: 4, 0x1908: 4, 0x8051: 3, 0x8c41: 3, 0x8229: 1, 0x822b: 2})[format] ?? 0;
  const put = (texture, size) => { if (!texture) return; bytes += size - (sizes.get(texture) ?? 0); sizes.set(texture, size); };
  gl.texStorage2D = function (target, levels, format, wide, high) { texStorage2D.apply(this, arguments); put(bound(this, target), all(wide, high, 1, levels, of(format))); };
  gl.texImage2D = function (target, level, format, ...rest) {
    texImage2D.apply(this, arguments);
    const from = rest.length > 3 ? rest : [rest[2].width, rest[2].height];
    if (level === 0 && target === this.TEXTURE_2D) put(bound(this, target), all(from[0], from[1], 1, 1, of(format)));
  };
  gl.generateMipmap = function (target) { generateMipmap.apply(this, arguments); const own = bound(this, target), size = sizes.get(own); if (size) { put(own, size * 4 / 3); } };
  gl.deleteTexture = function (texture) { put(texture, 0); return deleteTexture.apply(this, arguments); };
  return () => bytes;
}
/** The work of this thread that a frame leaves to others who call back: what comes back from the graphics processor. */
function overheard() {
  const real = GPUBuffer.prototype.mapAsync;
  let spent = 0;
  GPUBuffer.prototype.mapAsync = function (...how) {
    const own = real.apply(this, how);
    return {then: (good, bad) => own.then(value => { const began = performance.now(); try { return good?.(value); } finally { spent += performance.now() - began; } }, bad)};
  };
  return () => { const own = spent; spent = 0; return own; };
}

/**
 * Loads all, and says how long it was until what is seen first is whole. Then the walk, on the screen, `seconds` long; leaps to eight other
 * places, and how long it was until all was there that is seen from them; and frames as fast as they go, with two on the way.
 */
export async function measurePlots({engine, webgpu, side, many, folder, width, height, seconds = 8, through = 200, shown = true}) {
  const canvas = Object.assign(document.createElement('canvas'), {width, height});
  document.body.replaceChildren(canvas);
  const pixels = webgpu && !shown ? aside(canvas) : null;
  const bytes = counted(), called = engine === 'this-3d' ? overheard() : () => 0, field = await load(folder, many), half = field.across * field.wide / 2;
  const modules = {'this-3d': () => import('./plots-this-3d.js'), three: () => import('./plots-three.js'), babylon: () => import('./plots-babylon.js'), playcanvas: () => import('./plots-playcanvas.js')};
  // At the height of an eye, along a line that bends, a little down.
  const look = share => {
    const x = (1.7 * share - 0.85) * half, z = Math.sin(3 * share) * 0.6 * half - 0.2 * half;
    const a = [(1.7 * (share + 0.02) - 0.85) * half, Math.sin(3 * (share + 0.02)) * 0.6 * half - 0.2 * half];
    const to = [a[0] - x, a[1] - z], long = Math.hypot(...to);
    return {eye: [x, 1.9, z], at: [x + 8 * to[0] / long, 0.4, z + 8 * to[1] / long]};
  };
  const {open} = await modules[engine](), began = performance.now(), own = await open(canvas, field, {webgpu, side, lights});
  const settle = async view => {
    const from = performance.now();
    do { own.draw(view); await own.done(); if (shown) await next(); if (performance.now() - from > 240_000) throw new Error('it is not whole after four minutes'); } while (!await own.whole());
    return performance.now() - from;
  };
  await settle(look(0));
  const whole = performance.now() - began;
  const frames = [], gaps = [];
  called();
  if (shown) for (let share = 0, last = await next(), from = last; share < 1;) {
    const at = performance.now();
    own.draw(look(share));
    frames.push(performance.now() - at + called());
    const now = await next();
    gaps.push(now - last);
    last = now;
    share = (now - from) / 1000 / seconds;
  }
  let jump = 0;
  if (engine === 'this-3d' && side) for (let k = 0; k < (shown ? 8 : 1); k++) jump = Math.max(jump, await settle(look((0.37 + 0.618 * (k + 1)) % 1)) - own.calm());
  const times = [];
  for (let round = 0; round < (shown ? 5 : 1); round++) {
    const way = [], started = performance.now();
    for (let k = 0; k < through; k++) {
      own.draw(look(0.2 + 0.1 * round + 0.0002 * k));
      way.push(own.done());
      if (way.length > 2) await way.shift();
    }
    await Promise.all(way);
    times.push((performance.now() - started) / through);
  }
  // One that stays, for who looks.
  await settle(look(0.3));
  if (pixels) await fetch(`/look/${engine}-${side}`, {method: 'POST', body: await pixels()});
  await next();
  return {name: own.name, bytes: bytes(), whole: Math.round(whole), ...engine === 'this-3d' && side && {jump: Math.round(jump), told: await own.told()},
    ...frames.length && {main: sorted(frames)[Math.floor(0.95 * frames.length)], perSecond: Math.round(gaps.length * 1000 / gaps.reduce((a, b) => a + b, 0))}, ms: sorted(times)[times.length >> 1].toFixed(2)};
}

/** Une marche, puis des sauts, comme une application les dessine : une image par rafraîchissement, sans attendre la carte. */
export async function measureStream({side, many, folder, width, height, tune, seconds = 6, leaps = 8}) {
  globalThis.TUNE = tune;
  globalThis.HUNG = [];
  const canvas = Object.assign(document.createElement('canvas'), {width, height});
  document.body.replaceChildren(canvas);
  if (tune.wait) aside(canvas);
  const spent = {}, time = (type, name) => { const real = type.prototype[name]; type.prototype[name] = function (...how) { const from = performance.now(); try { return real.apply(this, how); } finally { spent[name] = (spent[name] ?? 0) + performance.now() - from; } }; };
  for (const [type, names] of [[GPUQueue, ['writeBuffer', 'submit']], [GPUCommandEncoder, ['copyBufferToTexture', 'finish']], [GPUDevice, ['createBuffer']], [GPUBuffer, ['getMappedRange', 'unmap']]]) for (const name of names) time(type, name);
  const called = overheard(), field = await load(folder, many), half = field.across * field.wide / 2;
  const look = share => {
    const x = (1.7 * share - 0.85) * half, z = Math.sin(3 * share) * 0.6 * half - 0.2 * half;
    const a = [(1.7 * (share + 0.02) - 0.85) * half, Math.sin(3 * (share + 0.02)) * 0.6 * half - 0.2 * half];
    const to = [a[0] - x, a[1] - z], long = Math.hypot(...to);
    return {eye: [x, 1.9, z], at: [x + 8 * to[0] / long, 0.4, z + 8 * to[1] / long]};
  };
  const {open} = await import('./plots-this-3d.js'), own = await open(canvas, field, {webgpu: true, side, lights});
  const still = async (view, most = 8000) => {
    globalThis.RUNS = [];
    const from = await next(), line = [];
    let calm = 0, whole = 0;
    for (;;) {
      own.draw(view);
      if (tune.wait) await own.done();
      const now = await next(), p = globalThis.PEEK?.() ?? {away: 0, waits: 0, lacking: 0, looked: 0, finer: 1};
      line.push([Math.round(now - from), p.looked, p.lacking, p.away, p.waits, +p.finer.toFixed(2), p.lag, p.window]);
      if (p.lacking) { calm = 0; whole = now - from; } else if (p.away || p.waits) calm = 0; else calm++;
      if (calm > 24 || now - from > most) return {whole: Math.round(whole), line, runs: [globalThis.RUNS.length, globalThis.RUNS.reduce((n, [a]) => n + a, 0), Math.round(globalThis.RUNS.reduce((n, [, a]) => n + a, 0) / 1024), Math.round(sorted(globalThis.RUNS.map(([, , ms]) => ms))[globalThis.RUNS.length >> 1] ?? 0)]};
    }
  };
  const begun = await still(look(0), 20_000), frames = [], all = [];
  await own.whole();
  called(); globalThis.HUNG.length = 0; globalThis.CARRIED = 0;
  for (let share = 0, from = await next(); share < 1;) {
    const before = {...spent}, carried = globalThis.CARRIED ?? 0, at = performance.now();
    own.draw(look(share));
    const drawn = performance.now() - at, heard = called();
    frames.push(drawn + heard);
    if (tune.wait) await own.done();
    all.push({drawn, heard, carried: (globalThis.CARRIED ?? 0) - carried, ...Object.fromEntries(Object.entries(spent).map(([name, x]) => [name, x - (before[name] ?? 0)]))});
    share = (await next() - from) / 1000 / seconds;
  }
  const order = frames.map((x, k) => [x, k]).sort((a, b) => a[0] - b[0]), about = p => Object.fromEntries(Object.entries(all[order[Math.floor(p * order.length)][1]]).map(([name, x]) => [name, +x.toFixed(2)]));
  const pages = sorted(globalThis.PAGES.slice(-frames.length));
  const walk = {hung: [pages[pages.length >> 1], pages[Math.floor(0.95 * pages.length)], pages.at(-1)], frames: frames.length, main50: sorted(frames)[frames.length >> 1].toFixed(2), main95: sorted(frames)[Math.floor(0.95 * frames.length)].toFixed(2), at50: about(0.5), at95: about(0.95), pages: globalThis.HUNG.reduce((sum, [n]) => sum + n, 0), most: Math.max(0, ...globalThis.HUNG.map(([n]) => n))};
  globalThis.HUNG.length = 0;
  const jumps = [];
  for (let k = 0; k < leaps; k++) jumps.push(await still(look((0.37 + 0.618 * (k + 1)) % 1)));
  const hung = globalThis.HUNG, by = {};
  for (const [n, , ms] of hung) { const own = by[Math.ceil(n / 32) * 32] ??= [0, 0, 0]; own[0]++; own[1] += n; own[2] += ms; }
  return {begun: begun.whole, walk, jumps: jumps.map(({whole}) => whole), runs: jumps.map(({runs}) => runs.join('/')), lines: jumps.map(({line}) => line.filter(([, , lacking, away, waits], k) => (lacking || away || waits) && k % 2 === 0).map(own => own.join(' '))), gpu: Object.fromEntries(Object.entries(by).map(([n, [many, pages, ms]]) => [n, `${many} frames, ${(pages / many).toFixed(0)} pages, ${(ms / many).toFixed(2)} ms`]))};
}
