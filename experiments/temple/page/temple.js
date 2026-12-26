import {createVirtualGeometry, openPictures, virtualView} from './engine/virtual-geometry.js';
import {frame} from './engine/virtual-geometry-program.js';
// What a piece of a program takes: it is cut out before anything is made of it.
if (location.search.includes('essai=')) await import('./probe.js');
// To see what each step of a frame takes, each is a pass of its own.
if (location.hash.startsWith('#mesure-pas')) frame.passes = frame.passes.flatMap(pass => pass.compute ? pass.compute.map(step => ({...pass, name: `${pass.name}: ${step.program}`, compute: [step]})) : [pass]);

const $ = id => document.getElementById(id), says = text => { $('says').textContent = text; };
const canvas = $('view'), told = $('told'), unit = v => { const l = Math.hypot(...v); return v.map(x => x / l); }, clamp = (x, a, b) => Math.min(Math.max(x, a), b), mix = (a, b, t) => a + (b - a) * t;
const numbers = new Intl.NumberFormat('fr-FR'), phone = location.hash.includes('petit') || matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 700;
const DATA = './data/';

// What is on the ground and what is in the way, as the file has it.
let yard = null;
const FLOORS = [[6.75, 12.8, 0.968], [7.6, 13.8, 0.641], [8.8, 15.1, 0.314]];
function heightAt(x, z) {
  for (const [half, long, high] of FLOORS) if (Math.abs(x) < half && Math.abs(z) < long) return high;
  const u = clamp((x + 36) * 2, 0, 143.99), v = clamp((z + 36) * 2, 0, 143.99), i = Math.floor(u), j = Math.floor(v), at = (a, b) => yard.ground[(j + b) * 145 + i + a] / 100;
  return mix(mix(at(0, 0), at(1, 0), u - i), mix(at(0, 1), at(1, 1), u - i), v - j);
}
function outOfTheWay(p) {
  for (const [x, z, r] of yard.round) {
    const dx = p[0] - x, dz = p[1] - z, far = Math.hypot(dx, dz), least = r + 0.28;
    if (far < least && far > 1e-6) { p[0] = x + dx / far * least; p[1] = z + dz / far * least; }
  }
  for (const [x0, z0, x1, z1] of yard.walls) {
    const a = p[0] - (x0 - 0.28), b = x1 + 0.28 - p[0], c = p[1] - (z0 - 0.28), d = z1 + 0.28 - p[1], least = Math.min(a, b, c, d);
    if (least <= 0) continue;
    if (least === a) p[0] -= a; else if (least === b) p[0] += b; else if (least === c) p[1] -= c; else p[1] += d;
  }
  const far = Math.hypot(p[0], p[1]);
  if (far > 33) { p[0] *= 33 / far; p[1] *= 33 / far; }
}

// The way round that is shown to whoever only looks: where one is, and what one looks at.
const WAY = [
  [7.5, 24, -0.5, 3.2, 0], [4.2, 21.6, -1, 3.2, 0], [1.4, 18.6, -0.4, 3.0, 4], [0, 15.4, 0, 3.0, 5], [0, 12.6, 0, 2.6, 2], [0, 9.6, -0.2, 2.3, -4],
  [0.3, 6.2, -1.2, 2.2, -5], [-0.7, 1.6, 0.5, 2.0, -9], [0.4, -2.6, 2.6, 2.9, -7], [0.7, -5.2, -2.6, 2.6, 0.5], [-0.2, -2.0, -0.4, 2.6, 9], [-0.3, 3.4, 0.2, 2.4, 13], [0, 8.4, 1.8, 2.2, 14],
  [1.7, 10.2, 5.0, 2.6, 7], [4.4, 9.7, 5.0, 2.4, -4], [4.6, 3.6, 5.2, 2.2, -8], [4.6, -3.4, 4.4, 2.3, -14], [4.4, -9.6, -2, 2.4, -11], [0.6, -10.4, -7, 2.6, -6], [-4.4, -9.8, -4.8, 2.4, 2],
  [-4.6, -3.4, -4.8, 2.2, 8], [-4.6, 3.6, -5.2, 2.3, 14], [-4.4, 9.6, -1, 2.0, 14], [-2.0, 10.4, 1.5, 1.6, 20], [0, 13.2, 3, 1.4, 22], [2.6, 17.2, 7, 1.5, 14], [8.6, 18.6, 6, 2.4, 6], [12.8, 14.6, 4, 2.8, 2], [14.4, 17.6, 0, 2.8, 0], [11.6, 23.0, -1, 3.0, 0],
];
const PACE = 1.15;
function onTheWay(k, t, of) {
  const at = i => WAY[(k + i + WAY.length) % WAY.length].slice(...of), [a, b, c, d] = [at(-1), at(0), at(1), at(2)];
  return b.map((_, i) => 0.5 * (2 * b[i] + (c[i] - a[i]) * t + (2 * a[i] - 5 * b[i] + 4 * c[i] - d[i]) * t * t + (3 * b[i] - a[i] - 3 * c[i] + d[i]) * t * t * t));
}
const legs = WAY.map((_, k) => { let long = 0, last = onTheWay(k, 0, [0, 2]); for (let n = 1; n <= 16; n++) { const p = onTheWay(k, n / 16, [0, 2]); long += Math.hypot(p[0] - last[0], p[1] - last[1]); last = p; } return long; });
let leg = 0, share = 0;
function goOn(seconds) {
  for (let left = PACE * seconds; left > 0;) {
    const rest = (1 - share) * legs[leg];
    if (left < rest) { share += left / legs[leg]; break; }
    left -= rest; share = 0; leg = (leg + 1) % WAY.length;
  }
  const at = onTheWay(leg, share, [0, 2]), to = onTheWay(leg, share, [2, 5]);
  return {at, to};
}

const HOURS = {
  day: {sun: unit([0.55, 0.62, 0.55]), light: [3.4, 3.1, 2.6], above: [0.30, 0.42, 0.66], below: [0.20, 0.17, 0.13], exposure: 0.62, turbidity: 3, fog: [[0.62, 0.70, 0.80], 0.0022], lamps: 0},
  dusk: {sun: unit([0.86, 0.13, 0.46]), light: [4.4, 1.9, 0.70], above: [0.17, 0.22, 0.40], below: [0.12, 0.09, 0.07], exposure: 0.95, turbidity: 6, fog: [[0.72, 0.48, 0.32], 0.0045], lamps: 0.8},
  night: {sun: unit([-0.5, 0.6, -0.4]), light: [0.012, 0.016, 0.026], above: [0.004, 0.006, 0.012], below: [0.001, 0.001, 0.002], exposure: 1.5, turbidity: 2, fog: [[0.006, 0.008, 0.014], 0.004], lamps: 2.6},
};
/** What a view is told of the light of an hour. */
function lightOf(name) {
  const own = HOURS[name], four = v => [...v, 0];
  const sky = name === 'night' ? {mode: 'gradient', zenith: [0.0015, 0.003, 0.008], horizon: [0.008, 0.011, 0.02], ground: [0.001, 0.001, 0.001]} : {mode: 'procedural', sunDirection: own.sun, turbidity: own.turbidity};
  return {sun: [...own.sun, 0.00465], sunlight: four(own.light), above: four(own.above), below: four(own.below), behind: four(own.above), steady: true, bounced: true,
    environment: {sky, fog: {mode: 'exp2', color: own.fog[0], density: own.fog[1]}, exposure: own.exposure, toneMapping: 'agx'}};
}
const lampsOf = name => HOURS[name].lamps ? yard.lamps.map(([x, y, z]) => ({position: [x, y + 0.68, z], color: [1, 0.55, 0.22], intensity: HOURS[name].lamps, distance: 9, castsShadow: true, radius: 0.12})) : [];
const fovOf = (width, height) => width > height ? 55 : 72;
let hour = 'day', show = 0, walking = true, yaw = 0, pitch = 0, high = null, aside = [0, 0], freed = 0;
const at = [WAY[0][0], WAY[0][1]], keys = new Set(), push = [0, 0];

function rowsOf([, , x, y, z, a, b, c, w, s]) {
  return Float32Array.of((1 - 2 * (b * b + c * c)) * s, 2 * (a * b - c * w) * s, 2 * (a * c + b * w) * s, x, 2 * (a * b + c * w) * s, (1 - 2 * (a * a + c * c)) * s, 2 * (b * c - a * w) * s, y, 2 * (a * c - b * w) * s, 2 * (b * c + a * w) * s, (1 - 2 * (a * a + b * b)) * s, z);
}
/** A file, with how much of it is there told as it comes. */
async function fetched(name, heard) {
  const answer = await fetch(DATA + name);
  if (!answer.ok) throw new Error(`${name} manque (${answer.status})`);
  if (!answer.body) { const all = await answer.arrayBuffer(); heard(all.byteLength); return all; }
  const parts = [], reader = answer.body.getReader();
  let long = 0;
  for (;;) { const {done, value} = await reader.read(); if (done) break; parts.push(value); long += value.byteLength; heard(value.byteLength); }
  const all = new Uint8Array(long);
  let to = 0;
  for (const part of parts) { all.set(part, to); to += part.byteLength; }
  return all.buffer;
}

async function begin() {
  if (!navigator.gpu) throw new Error('Ce navigateur ne donne pas accès à WebGPU. Il faut Safari 26 ou plus récent, Chrome ou Edge.');
  const adapter = await navigator.gpu.requestAdapter({powerPreference: 'high-performance'});
  if (!adapter) throw new Error('Aucune carte graphique n’est offerte à cette page.');
  const has = name => adapter.features.has(name), limits = Object.fromEntries(['maxStorageBufferBindingSize', 'maxBufferSize', 'maxStorageBuffersPerShaderStage'].map(name => [name, adapter.limits[name]]));
  const device = await adapter.requestDevice({requiredLimits: limits, requiredFeatures: ['texture-compression-bc', ...location.hash.startsWith('#mesure') ? ['timestamp-query'] : []].filter(has)});
  const format = navigator.gpu.getPreferredCanvasFormat(), context = canvas.getContext('webgpu');
  context.configure({device, format, alphaMode: 'opaque'});
  yard = JSON.parse(new TextDecoder().decode(await fetched('ruins.json', () => {})));
  const whole = yard.surfaces.reduce((sum, {bytes}) => sum + bytes, 0) + yard.pictureBytes;
  let there = 0;
  const heard = many => { there += many; $('bar').style.width = `${(100 * Math.min(there / whole, 1)).toFixed(1)}%`; };
  const [pics, ...surfaces] = await Promise.all([fetched('ruins.pics', heard), ...yard.surfaces.map(({name}) => fetched(`${name}.clus`, heard))]);
  says('Les programmes de la carte graphique se préparent…');
  const pictures = await openPictures(new Blob([pics]));
  const rooms = phone ? {clusters: 1 << 18, visible: 1 << 16, triangles: 1 << 22, near: 1 << 13, leaves: 490, pages: 1024} : {clusters: 1 << 19, visible: 1 << 17, triangles: 1 << 23, near: 1 << 14, pages: 2048};
  const drawing = createVirtualGeometry(device, {surfaces, format, pictures, rooms});
  await drawing.ready();
  const tints = [[1, 0.95, 0.86], [1, 0.90, 0.76], [0.92, 0.90, 0.86], [1, 0.98, 0.90], [0.86, 0.80, 0.70], [0.98, 0.88, 0.72]];
  // How brightly the coal glows goes with how much its lamp gives.
  const matters = lamps => [{roughness: 1, picture: 0}, ...tints.map(baseColor => ({baseColor, roughness: 1, picture: 1})), {baseColor: [0.03, 0.027, 0.025], roughness: 0.95},
    ...[[0.5, 0.05, 0.004], [1.7, 0.30, 0.02], [3.2, 0.85, 0.07]].map(own => ({baseColor: [0.03, 0.025, 0.02], roughness: 0.95, emissive: own.map(x => x * (lamps ? 0.55 + 0.45 * lamps : 0.15))}))];
  drawing.stand(yard.things.map(own => ({surface: own[0], matter: own[1], scale: own[9], rows: rowsOf(own)})));
  return {device, adapter, context, format, drawing, matters};
}

/** As many pixels as the machine draws in time: the picture is told from fewer where it does not. */
const SHARES = [1, 0.85, 0.72, 0.6, 0.5];
const pace = {step: phone ? 3 : 1, busy: [], since: 0, ms: 0, frames: 0, began: 0, rate: 0};
let screen_ = [0, 0], tell = null, cut = true;

function sized(drawing) {
  const dense = Math.min(devicePixelRatio || 1, 2), wide = canvas.clientWidth * dense, tall = canvas.clientHeight * dense, less = Math.min(1, Math.sqrt((phone ? 1.6e6 : 3.7e6) / Math.max(wide * tall, 1)));
  const size = [wide, tall].map(x => Math.max(2, Math.round(x * less)));
  if (size[0] === screen_[0] && size[1] === screen_[1] && !sized.again) return;
  sized.again = false;
  [canvas.width, canvas.height] = screen_ = size;
  drawing.resize(size[0], size[1], SHARES[pace.step]);
  cut = true;
}

function run({device, adapter, context, drawing, matters}) {
  const setHour = name => {
    hour = name;
    drawing.make(matters(HOURS[name].lamps));
    drawing.shine(lampsOf(name));
    for (const button of $('hours').children) button.setAttribute('aria-pressed', String(button.dataset.hour === name));
  };
  setHour(hour);
  $('hours').onclick = ({target}) => { if (target.dataset.hour) setHour(target.dataset.hour); };
  $('shows').onclick = ({target}) => { if (target.dataset.show) { show = Number(target.dataset.show); for (const button of $('shows').children) button.setAttribute('aria-pressed', String(button === target)); } };
  const walk = on => { walking = on; $('walk').setAttribute('aria-pressed', String(on)); if (on) { aside = [0, 0]; cut = true; } };
  $('walk').onclick = () => walk(!walking);

  // A drag turns the head; on a screen that is touched the left half of it walks.
  const fingers = new Map(), stick = $('stick');
  canvas.onpointerdown = event => {
    const walks = event.pointerType === 'touch' && event.clientX < innerWidth * 0.4 && ![...fingers.values()].some(own => own.walks);
    fingers.set(event.pointerId, {x: event.clientX, y: event.clientY, walks, from: [event.clientX, event.clientY]});
    canvas.setPointerCapture(event.pointerId);
    canvas.focus({preventScroll: true});
  };
  canvas.onpointermove = event => {
    const own = fingers.get(event.pointerId);
    if (!own) return;
    const dx = event.clientX - own.x, dy = event.clientY - own.y;
    [own.x, own.y] = [event.clientX, event.clientY];
    if (own.walks) {
      const x = own.x - own.from[0], y = own.y - own.from[1], far = Math.hypot(x, y);
      if (far < 8 && !stick.style.display) return;
      if (walking) walk(false);
      Object.assign(stick.style, {display: 'block', left: `${own.from[0]}px`, top: `${own.from[1]}px`});
      const less = Math.min(1, 50 / Math.max(far, 1e-6));
      stick.firstElementChild.style.transform = `translate(${x * less}px, ${y * less}px)`;
      [push[0], push[1]] = [x * less / 50, y * less / 50];
      return;
    }
    const by = 0.0032 * (event.pointerType === 'touch' ? 1.5 : 1);
    if (walking) { aside[0] -= dx * by; aside[1] = clamp(aside[1] - dy * by, -1, 1); freed = performance.now(); } else { yaw -= dx * by; pitch = clamp(pitch - dy * by, -1.4, 1.4); }
  };
  canvas.onpointerup = canvas.onpointercancel = event => {
    if (fingers.get(event.pointerId)?.walks) { push[0] = push[1] = 0; stick.style.display = ''; }
    fingers.delete(event.pointerId);
  };
  const KEYS = {KeyW: 'on', ArrowUp: 'on', KeyS: 'back', ArrowDown: 'back', KeyA: 'left', ArrowLeft: 'left', KeyD: 'right', ArrowRight: 'right', ShiftLeft: 'fast', ShiftRight: 'fast'};
  addEventListener('keydown', event => { const key = KEYS[event.code]; if (!key || event.metaKey || event.ctrlKey || event.target.closest?.('button')) return; keys.add(key); if (key !== 'fast' && walking) walk(false); event.preventDefault(); });
  addEventListener('keyup', event => keys.delete(KEYS[event.code]));
  addEventListener('blur', () => keys.clear());

  let last = performance.now(), lost = false, under = 0;
  device.lost.then(({message}) => { lost = true; fail(new Error(`La carte graphique a rendu la main : ${message || 'sans dire pourquoi'}. Rechargez la page.`)); });
  device.addEventListener('uncapturederror', ({error}) => { if (!run.failed) { run.failed = true; console.error(error.message); report({error: error.message.slice(0, 900)}); } });

  function frame(now) {
    if (lost) return;
    requestAnimationFrame(frame);
    const seconds = Math.min((now - last) / 1000, 0.1);
    last = now;
    if (document.hidden) return;
    if (under > 2) return;
    sized(drawing);
    let eye, to;
    if (walking) {
      const way = goOn(cut && pace.frames < 3 ? 0 : seconds);
      [at[0], at[1]] = way.at;
      const floor = heightAt(at[0], at[1]);
      high = high === null ? floor : mix(high, floor, 1 - Math.exp(-6 * seconds));
      const d = [way.to[0] - at[0], way.to[1] - (high + 1.68), way.to[2] - at[1]], back = performance.now() - freed > 2500 ? Math.exp(-1.6 * seconds) : 1;
      aside = aside.map(x => x * back);
      yaw = Math.atan2(-d[0], -d[2]) + aside[0];
      pitch = clamp(Math.atan2(d[1], Math.hypot(d[0], d[2])) + aside[1], -1.4, 1.4);
    } else {
      const go = [push[0] + (keys.has('right') - keys.has('left')), push[1] + (keys.has('back') - keys.has('on'))], far = Math.hypot(...go), speed = (keys.has('fast') ? 4.2 : 1.9) * seconds * Math.min(1, far) / Math.max(far, 1e-6);
      at[0] += (go[0] * Math.cos(yaw) + go[1] * Math.sin(yaw)) * speed;
      at[1] += (-go[0] * Math.sin(yaw) + go[1] * Math.cos(yaw)) * speed;
      outOfTheWay(at);
      high = mix(high ?? heightAt(...at), heightAt(...at), 1 - Math.exp(-9 * seconds));
    }
    eye = [at[0], high + 1.68, at[1]];
    to = [eye[0] - Math.sin(yaw) * Math.cos(pitch), eye[1] + Math.sin(pitch), eye[2] - Math.cos(yaw) * Math.cos(pitch)];
    const [width, height] = screen_, encoder = device.createCommandEncoder(), began = performance.now();
    drawing.draw(encoder, {...lightOf(hour), ...virtualView({eye, at: to, fov: fovOf(width, height), near: 0.05}, width, height), show, cut}, context.getCurrentTexture().createView());
    device.queue.submit([encoder.finish()]);
    cut = false;
    pace.main = mix(pace.main ?? 1, performance.now() - began, 0.05);
    under++;
    device.queue.onSubmittedWorkDone().then(() => { under--; pace.busy.push(performance.now() - began); if (pace.busy.length > 60) pace.busy.shift(); });
    paced(now, drawing);
  }
  function paced(now, drawing) {
    pace.frames++;
    if (!pace.began) pace.began = now;
    if (now - pace.began < 1000) return;
    pace.rate = pace.count * 1000 / (now - pace.began);
    pace.count = 0; pace.began = now;
    if (!pace.busy.length || pace.frames < 90) return;
    pace.ms = [...pace.busy].sort((a, b) => a - b)[pace.busy.length >> 1];
    const wait = now - pace.since;
    if (wait > 2500 && pace.rate < 52 && pace.ms > 15 && pace.step < SHARES.length - 1) { pace.step++; pace.since = now; sized.again = true; pace.busy = []; pace.fell = now; }
    else if (wait > 9000 && pace.ms < 8.5 && pace.rate > 56 && pace.step > 0 && now - (pace.fell ?? -1e9) > 40_000) { pace.step--; pace.since = now; sized.again = true; pace.busy = []; }
    if (!pace.asking) {
      pace.asking = true;
      drawing.tell().then(own => { tell = own; shown(); if (pace.frames > 600 && !pace.reported) { pace.reported = true; report({}); } }, () => {}).finally(() => { pace.asking = false; });
    }
  }
  function shown() {
    const [width, height] = screen_, s = SHARES[pace.step];
    told.innerHTML = `<b>${numbers.format(Math.round(yard.inPlace / 1e6))} millions</b> de triangles en place<br><b>${numbers.format(tell.triangles[0] + tell.triangles[1])}</b> dessinés, choisis à chaque image<br>${pace.rate.toFixed(0)} images/s, ${pace.ms.toFixed(1).replace('.', ',')} ms, ${Math.round(width * s)} × ${Math.round(height * s)} vers ${width} × ${height}`;
  }
  pace.count = 0;
  const counted = frame;
  requestAnimationFrame(function begins(now) { last = now; $('cover').classList.add('gone'); counted(now); });
  const more = requestAnimationFrame;
  (function count() { more(() => { pace.count++; count(); }); })();

  /** What this machine says of itself, for whoever made the page. */
  function report(more) {
    const info = adapter.info ?? {}, own = {at: new Date().toISOString(), agent: navigator.userAgent, gpu: [info.vendor, info.architecture, info.device, info.description].filter(Boolean).join(' '), screen: screen_, share: SHARES[pace.step], rate: pace.rate, ms: pace.ms, main: pace.main, hour, show, tell, ...more};
    globalThis.temple = own;
    globalThis.templeReport?.(own);
  }
}

function fail(error) {
  console.error(error);
  says(error.message || String(error));
  $('bar').parentElement.style.display = 'none';
  $('cover').classList.remove('gone');
}
/** As fast as it goes, with two frames on the way, along the way round: what a frame takes at each hour, for a script that looks on (`#mesure`). */
async function measured({device, format, drawing, matters}) {
  device.addEventListener('uncapturederror', ({error}) => { globalThis.templeSays?.({error: error.message.slice(0, 900)}); });
  const out = {sizes: [], pictures: []}, target = (width, height) => device.createTexture({size: [width, height], format, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC});
  const from = (k, t) => { const [x, z] = onTheWay(k, t, [0, 2]), to = onTheWay(k, t, [2, 5]); return {eye: [x, heightAt(x, z) + 1.68, z], at: to}; };
  const draw = (own, view, width, height, more) => { const encoder = device.createCommandEncoder(); drawing.draw(encoder, {...lightOf(more.hour), ...more.hard && {sun: [...HOURS[more.hour].sun, 0]}, ...virtualView({...view, fov: fovOf(width, height), near: 0.05}, width, height), show: more.show ?? 0, cut: !!more.cut}, own.createView()); device.queue.submit([encoder.finish()]); };
  const done = () => device.queue.onSubmittedWorkDone();
  const {sizes, places, frames, hours, parts = [], trials = [], timed = []} = globalThis.templeAsks;
  for (const {size: [width, height], share, hour: name, place, hard, calm = 90, many = 40} of trials) {
    drawing.resize(width, height, share);
    const own = target(width, height), all = [];
    drawing.make(matters(HOURS[name].lamps)); drawing.shine(lampsOf(name));
    for (let n = 0; n < calm; n++) { draw(own, from(place, 0), width, height, {hour: name, hard, cut: n === 0}); await done(); }
    for (let round = 0; round < 4; round++) all.push((await time(() => draw(own, from(place, 0), width, height, {hour: name, hard}), many)).ms);
    await globalThis.templeSays?.({tried: location.search, all, size: `${width}x${height}`, hour: name, place, hard});
    own.destroy();
  }
  // Where the graphics processor says when it began and ended: each pass of a frame, in a frame as it is.
  if (timed.length) await globalThis.templeSays?.({features: [...device.features]});
  if (timed.length && device.features.has('timestamp-query')) for (const {size: [width, height], share, hour: name, place, calm = 90, many = 60} of timed) {
    drawing.resize(width, height, share);
    const own = target(width, height), most = 256, clock = device.createQuerySet({type: 'timestamp', count: most}), told = device.createBuffer({size: 8 * most, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC}), sums = new Map();
    drawing.make(matters(HOURS[name].lamps)); drawing.shine(lampsOf(name));
    for (let n = 0; n < calm; n++) { draw(own, from(place, 0), width, height, {hour: name, cut: n === 0}); await done(); }
    const wholes = [];
    for (let n = 0; n < many; n++) {
      const encoder = device.createCommandEncoder(), names = [], stamp = how => { const k = names.push(how.label ?? '?') - 1; return {...how, timestampWrites: {querySet: clock, beginningOfPassWriteIndex: 2 * k, endOfPassWriteIndex: 2 * k + 1}}; };
      const wrapped = new Proxy(encoder, {get: (of, key) => key === 'beginRenderPass' || key === 'beginComputePass' ? how => of[key](stamp(how)) : typeof of[key] === 'function' ? of[key].bind(of) : of[key]});
      drawing.draw(wrapped, {...lightOf(name), ...virtualView({...from(place, 0), fov: fovOf(width, height), near: 0.05}, width, height), show: 0, cut: false}, own.createView());
      const copy = device.createBuffer({size: 16 * names.length, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ});
      encoder.resolveQuerySet(clock, 0, 2 * names.length, told, 0);
      encoder.copyBufferToBuffer(told, 0, copy, 0, 16 * names.length);
      device.queue.submit([encoder.finish()]);
      await copy.mapAsync(GPUMapMode.READ);
      const at = new BigUint64Array(copy.getMappedRange());
      names.forEach((label, k) => { const list = sums.get(label) ?? sums.set(label, []).get(label); list.push(Number(at[2 * k + 1] - at[2 * k]) / 1e6); });
      wholes.push(Number(at.reduce((a, b) => a > b ? a : b) - at.reduce((a, b) => a < b ? a : b)) / 1e6);
      copy.destroy();
    }
    const middle = list => +[...list].sort((a, b) => a - b)[list.length >> 1].toFixed(3);
    await globalThis.templeSays?.({clocked: [...sums].map(([label, list]) => [label, middle(list), list.length / many]), whole: middle(wholes), size: `${width}x${height}`, share, hour: name, place});
    own.destroy(); told.destroy(); clock.destroy();
  }
  if (trials.length || timed.length) return out;
  // One pass more each time: what it takes is what is between.
  for (const {size: [width, height], share, hour: name, place} of parts) {
    drawing.resize(width, height, share);
    const own = target(width, height), all = [];
    drawing.make(matters(HOURS[name].lamps)); drawing.shine(lampsOf(name));
    for (let n = 0; n < 90; n++) { draw(own, from(place, 0), width, height, {hour: name, cut: n === 0}); await done(); }
    for (let round = 0; round < 3; round++) for (let k = 1; k <= drawing.passes.length; k++) {
      drawing.only(k);
      (all[k - 1] ??= []).push((await time(() => draw(own, from(place, 0), width, height, {hour: name}), 50)).ms);
    }
    drawing.only();
    const ms = all.map(own => own.sort((a, b) => a - b)[1]);
    await globalThis.templeSays?.({parts: drawing.passes.map((pass, k) => [pass, +(ms[k] - (ms[k - 1] ?? 0)).toFixed(2)]), all: ms.at(-1), size: `${width}x${height}`, share, hour: name, place});
    own.destroy();
  }
  for (const [width, height, share] of sizes) {
    drawing.resize(width, height, share);
    const own = target(width, height);
    for (const name of hours) {
      drawing.make(matters(HOURS[name].lamps)); drawing.shine(lampsOf(name));
      for (const k of places) {
        for (let n = 0; n < 60; n++) { draw(own, from(k, 0), width, height, {hour: name, cut: n === 0}); await done(); }
        const still = await time(n => draw(own, from(k, 0), width, height, {hour: name}), frames);
        const goes = await time(n => draw(own, from(k, n * PACE / 60 / legs[k]), width, height, {hour: name}), frames), tell = await drawing.tell();
        const line = {size: `${width}x${height}`, share, hour: name, place: k, still, goes, triangles: tell.triangles, shadow: tell.shadow, short: tell.short, pictures: tell.pictures};
        out.sizes.push(line); await globalThis.templeSays?.(line);
      }
    }
    own.destroy();
  }
  async function time(draw, many) {
    const way = [], main = [];
    await done();
    const began = performance.now();
    for (let n = 0; n < many; n++) { const at = performance.now(); draw(n); main.push(performance.now() - at); way.push(done()); if (way.length > 2) await way.shift(); }
    await Promise.all(way);
    return {ms: +((performance.now() - began) / many).toFixed(2), main: +main.sort((a, b) => a - b)[Math.floor(0.95 * many)].toFixed(2)};
  }
  const {picture: [width, height], looks} = globalThis.templeAsks, own = target(width, height);
  drawing.resize(width, height, 1);
  for (const {hour: name, place, show} of looks) {
    drawing.make(matters(HOURS[name].lamps)); drawing.shine(lampsOf(name));
    for (let n = 0; n < 90; n++) { draw(own, from(place, 0), width, height, {hour: name, cut: n === 0, show}); await done(); }
    const row = Math.ceil(width / 64) * 256, copy = device.createBuffer({size: row * height, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ}), encoder = device.createCommandEncoder();
    encoder.copyTextureToBuffer({texture: own}, {buffer: copy, bytesPerRow: row}, [width, height]);
    device.queue.submit([encoder.finish()]);
    await copy.mapAsync(GPUMapMode.READ);
    const bytes = new Uint8Array(copy.getMappedRange()), sheet = new OffscreenCanvas(width, height), data = new ImageData(width, height);
    for (let y = 0; y < height; y++) data.data.set(bytes.subarray(y * row, y * row + 4 * width), 4 * width * y);
    for (let i = 0; i < data.data.length; i += 4) { if (format.startsWith('bgra')) [data.data[i], data.data[i + 2]] = [data.data[i + 2], data.data[i]]; data.data[i + 3] = 255; }
    copy.destroy();
    sheet.getContext('2d').putImageData(data, 0, 0);
    await globalThis.templeShows?.(`${name}-${place}-${show ?? 0}`, await sheet.convertToBlob({type: 'image/jpeg', quality: 0.92}));
  }
  return out;
}

if (location.hash.startsWith('#mesure')) globalThis.temple = begin().then(measured);
else begin().then(run).catch(fail);
