import {createVirtualGeometry, virtualView} from '../../web/src/virtual-geometry.js';
import {FIGURE, FLOOR, FOV, NEAR, lights} from './crowd.js';

/** This engine: a surface that bends, a hundred times over, and a picture that is told from many frames. */
export async function open(canvas, {figures, folder, rowsOf}, {shadow, steady = true, share = 1, bends = true}) {
  const adapter = await navigator.gpu.requestAdapter({powerPreference: 'high-performance'});
  const {maxStorageBufferBindingSize, maxBufferSize, maxStorageBuffersPerShaderStage} = adapter.limits;
  const device = await adapter.requestDevice({requiredLimits: {maxStorageBufferBindingSize, maxBufferSize, maxStorageBuffersPerShaderStage}});
  const format = navigator.gpu.getPreferredCanvasFormat(), context = canvas.getContext('webgpu');
  context.configure({device, format, alphaMode: 'opaque'});
  // Without the figure its programs know nothing of what bends.
  const surfaces = await Promise.all(['floor.clus', ...bends ? ['figure.clus'] : []].map(async file => (await fetch(folder + file)).arrayBuffer()));
  const drawing = createVirtualGeometry(device, {surfaces, format});
  await drawing.ready();
  drawing.resize(canvas.width, canvas.height, share);
  drawing.make([FLOOR, FIGURE].map(({color, roughness}) => ({baseColor: color, roughness})));
  const four = v => [...v, 0], light = {sun: four(lights.sun), sunlight: four(lights.sunlight), above: four(lights.above), below: four(lights.below), behind: four(lights.above), environment: {}};
  const floor = {surface: 0, rows: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0], matter: 0}, things = figures.map(({rows}) => ({surface: 1, rows, matter: 1, bones: null}));
  return {
    name: 'this-3d, WebGPU',
    draw({eye, at}, time, count) {
      for (let k = 0; k < count; k++) things[k].bones = rowsOf(k, time);
      drawing.stand([floor, ...things.slice(0, count)]);
      const encoder = device.createCommandEncoder();
      drawing.draw(encoder, {...light, ...virtualView({eye, at, fov: FOV, near: NEAR}, canvas.width, canvas.height), shadow, steady}, context.getCurrentTexture().createView());
      device.queue.submit([encoder.finish()]);
    },
    done: () => device.queue.onSubmittedWorkDone(),
    told: () => drawing.tell(),
    passes: drawing.passes,
    only: many => drawing.only(many),
    triangles: async () => (await drawing.tell()).triangles.reduce((a, b) => a + b, 0),
  };
}
