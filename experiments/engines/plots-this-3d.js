import {createVirtualGeometry, openPictures, virtualView} from '../../web/src/virtual-geometry.js';
import {FOV, NEAR} from './plots.js';

/** For how many pages there is room: with what else pictures take that is 157 MB where textures are in blocks. */
const ROOM = 45 * 49;
/** This engine: one file of pictures stands for as many as there are plots, each with its own pages, as if no two were alike. */
export async function open(canvas, {places, folder}, {side, lights}) {
  const adapter = await navigator.gpu.requestAdapter({powerPreference: 'high-performance'}), {maxStorageBufferBindingSize, maxBufferSize} = adapter.limits;
  const device = await adapter.requestDevice({requiredLimits: {maxStorageBufferBindingSize, maxBufferSize}, requiredFeatures: ['texture-compression-bc', ...globalThis.TUNE?.timed ? ['timestamp-query'] : []].filter(name => adapter.features.has(name))}), errors = [];
  device.addEventListener('uncapturederror', event => errors.push(event.error.message));
  const format = navigator.gpu.getPreferredCanvasFormat(), context = canvas.getContext('webgpu');
  context.configure({device, format, alphaMode: 'opaque'});
  let pictures = null;
  if (side) {
    const file = await openPictures(globalThis.TUNE?.blob ? await (await fetch(folder + 'plot.pics')).blob() : folder + 'plot.pics'), [one] = file.pictures, long = one.pages.length;
    pictures = {pictures: places.map((_, k) => ({...one, first: k * long})), page: which => file.page(which % long)};
  }
  const drawing = createVirtualGeometry(device, {surfaces: [await (await fetch(folder + 'plot.clus')).arrayBuffer()], format, pictures, rooms: {leaves: side ? ROOM : 0}});
  await drawing.ready();
  drawing.resize(canvas.width, canvas.height);
  drawing.make(places.map((_, k) => side ? {picture: k, baseColor: [1, 1, 1], roughness: 1, metallic: 1} : {baseColor: [0.35, 0.3, 0.22], roughness: 0.9}));
  drawing.stand(places.map(([x, y, z], k) => ({surface: 0, rows: [1, 0, 0, x, 0, 1, 0, y, 0, 0, 1, z], matter: k})));
  const four = v => [...v, 0], light = {sun: four(lights.sun), sunlight: four(lights.sunlight), above: four(lights.above), below: four(lights.below), shadow: false, steady: true};
  let calm = 0, since = 0;
  return {
    name: 'this-3d, WebGPU',
    draw({eye, at}) {
      const encoder = device.createCommandEncoder();
      drawing.draw(encoder, {...light, ...virtualView({eye, at, fov: FOV, near: NEAR}, canvas.width, canvas.height)}, context.getCurrentTexture().createView());
      device.queue.submit([encoder.finish()]);
    },
    done: () => device.queue.onSubmittedWorkDone(),
    // Each pixel is asked what it looks at in every sixteenth frame, and what it says takes some more to come back.
    async whole() {
      if (errors.length) throw new Error(errors[0]);
      const {waiting, lacking} = (await drawing.tell()).pictures;
      if (waiting || lacking) calm = 0;
      else if (calm++ === 0) since = performance.now();
      if (calm <= 24 && side) return false;
      calm = 0;
      return true;
    },
    calm: () => performance.now() - since,
    told: async () => (await drawing.tell()).pictures,
  };
}
