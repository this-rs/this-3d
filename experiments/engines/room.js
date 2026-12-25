// The room of `light_goes_on_in_a_room` in every engine, with what each has for light that goes on from what it falls on: for this one
// ways that are followed through the world, for Three what is on the screen (SSGI), for Babylon a map of what the sun falls on (RSM).
import {aside, sorted} from './support.js';

const next = () => new Promise(requestAnimationFrame);

/**
 * So many frames from where the eye is, then the picture; and how long a frame takes, with two on the way. `bounced: false` leaves the
 * light out that goes on: what it costs is what is between.
 */
export async function measureRoom({engine, webgpu, folder, width, height, bounced = true, frames = 64, through = 120, shown = true, tune = {}}) {
  const canvas = document.createElement('canvas');
  Object.assign(canvas, {width, height});
  document.body.replaceChildren(canvas);
  const pixels = webgpu && !shown ? aside(canvas) : null;
  const room = await (await fetch(folder + 'room.json')).json();
  const modules = {'this-3d': () => import('./room-this-3d.js'), three: () => import('./room-three.js'), babylon: () => import('./room-babylon.js')};
  const own = await (await modules[engine]()).open(canvas, room, {webgpu, folder, bounced, ...tune});
  const began = performance.now();
  // Programs are made ready first: these frames count for nothing.
  do { own.draw(); await own.done(); await next(); } while (!await own.ready?.() && performance.now() - began < 60_000);
  own.forget?.();
  for (let k = 0; k < frames; k++) { own.draw(); await own.done(); if (shown) await next(); }
  let data;
  if (pixels) data = await pixels();
  else {
    own.draw();
    const paper = Object.assign(document.createElement('canvas'), {width, height}).getContext('2d', {willReadFrequently: true});
    paper.drawImage(canvas, 0, 0);
    data = paper.getImageData(0, 0, width, height).data;
  }
  await fetch(`/look/${[engine, webgpu ? 'webgpu' : 'webgl', bounced ? 'bounced' : 'bare'].join('-')}`, {method: 'POST', body: data});
  const times = [];
  for (let round = 0; round < (through ? 5 : 0); round++) {
    const way = [], started = performance.now();
    for (let k = 0; k < through; k++) {
      own.draw();
      way.push(own.done());
      if (way.length > 2) await way.shift();
    }
    await Promise.all(way);
    times.push((performance.now() - started) / through);
  }
  return {name: own.name, bounced, ms: sorted(times)[times.length >> 1]?.toFixed(2), least: Math.min(...times).toFixed(2)};
}
