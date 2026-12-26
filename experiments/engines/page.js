import {measurePlots} from './plots.js';
import {measureCrowd} from './crowd.js';
import {measureRoom} from './room.js';
import {chooser, lights, load, step} from './scene.js';
import {aside, sorted} from './support.js';

const next = () => new Promise(requestAnimationFrame);
const at = (list, p) => sorted(list)[Math.min(list.length - 1, Math.floor(list.length * p))];
const round = x => Math.round(x * 100) / 100;

/**
 * The walk, on the screen for some seconds; then one frame at a time, from asking for it until it is done; then with two on the way.
 * The machine has other things to do, so a place is looked at `tries` times, as one who walks there does, and the quickest counts.
 * `whole` gives an engine every triangle, `shadow` asks for the shadow of the sun. With `looks`, nothing is measured: a picture is sent
 * from each of these shares of the walk.
 */
export async function measure({engine, webgpu, whole = false, folder, width = 1280, height = 720, seconds = 6, steps = 24, tries = 5, shown = true, shadow = false, dark = false, looks = null, ...more}) {
  const canvas = document.createElement('canvas');
  Object.assign(canvas, {width, height});
  document.body.replaceChildren(canvas);
  const pixels = webgpu && !shown ? aside(canvas) : null;
  const data = await load(folder), choose = chooser(data), modules = {nothing: () => import('./nothing.js'), 'this-3d': () => import('./this-3d.js'), three: () => import('./three.js'), babylon: () => import('./babylon.js'), playcanvas: () => import('./playcanvas.js')};
  const start = step(data.field.walk, 0), {batches} = choose(start, width, height, whole, shadow);
  const {open} = await modules[engine](), own = await open(canvas, data, batches, {webgpu, shadow, sunlight: dark ? [0, 0, 0] : lights.sunlight, ...more});
  const frame = share => { const view = step(data.field.walk, share), {triangles} = choose(view, width, height, whole, shadow); own.draw(view); return triangles; };
  // Programs are made ready while the first frames go by: how long that takes is told, and measured with nothing else.
  const began = performance.now();
  do { frame(0); await own.done(); await next(); } while (!await own.ready?.() && performance.now() - began < 30_000);
  for (let k = 0; k < 3; k++) { frame(k / 3); await own.done(); await next(); }
  if (looks) {
    const paper = Object.assign(document.createElement('canvas'), {width, height}).getContext('2d', {willReadFrequently: true});
    for (const [k, share] of looks.entries()) {
      // Whoever keeps something from one frame to the next has seen this place before.
      for (let i = 0; i < 3; i++) { frame(share); await own.done(); await next(); }
      frame(share);
      if (!pixels) paper.drawImage(canvas, 0, 0);
      await fetch(`/look/${[engine, webgpu ? 'webgpu' : 'webgl', more.error ?? 1, dark ? 'dark' : shadow ? 'shadow' : 'open', k].join('-')}`, {method: 'POST', body: pixels ? await pixels() : paper.getImageData(0, 0, width, height).data});
    }
    return {name: own.name, looks: looks.length};
  }
  const gaps = [], times = [], triangles = [];
  let last = await next();
  const from = last;
  for (let share = 0; shown && share < 1;) {
    frame(share);
    const now = await next();
    gaps.push(now - last);
    last = now;
    share = (now - from) / 1000 / seconds;
  }
  for (let k = 0; k < steps; k++) {
    let given, least = Infinity;
    for (let i = 0; i < tries; i++) {
      const began = performance.now();
      given = frame(k / steps + i / 3600);
      await own.done();
      least = Math.min(least, performance.now() - began);
    }
    times.push(least);
    triangles.push(own.triangles ? await own.triangles() : given);
    if (performance.now() - from > 60_000) break;
  }
  // As fast as they go, with two on the way at any time: a graphics processor that waits goes slower.
  const many = whole && !own.triangles ? 24 : 240, way = [], started = performance.now();
  for (let k = 0; k < (shown ? many : 4); k++) {
    frame(k / many);
    way.push(own.done());
    if (way.length > 2) await way.shift();
  }
  await Promise.all(way);
  const through = (performance.now() - started) / (shown ? many : 4);
  // One that stays, for who looks.
  frame(0.35);
  await next();
  return {name: own.name, whole, shadow, ...shown && {perSecond: round(gaps.length * 1000 / gaps.reduce((a, b) => a + b, 0)), gap: {middle: round(at(gaps, 0.5)), p95: round(at(gaps, 0.95))}},
    through: round(through), alone: {middle: round(at(times, 0.5)), p95: round(at(times, 0.95))}, triangles: Math.round(triangles.reduce((a, b) => a + b, 0) / triangles.length),
    unique: data.field.unique, inPlace: data.field.inPlace};
}
globalThis.engines = {measure, measureCrowd, measurePlots, measureRoom};
