import {createVirtualGeometry, virtualView} from '../../web/src/virtual-geometry.js';
import {FOV, NEAR, lights} from './scene.js';

/** This engine, by the same clock as the others: it chooses by itself what it draws of each surface, and tells afterwards how much that was. */
export async function open(canvas, {field, folder}, _, {shown}) {
  const adapter = await navigator.gpu.requestAdapter({powerPreference: 'high-performance'});
  const {maxStorageBufferBindingSize, maxBufferSize, maxStorageBuffersPerShaderStage} = adapter.limits;
  const device = await adapter.requestDevice({requiredLimits: {maxStorageBufferBindingSize, maxBufferSize, maxStorageBuffersPerShaderStage}});
  const format = navigator.gpu.getPreferredCanvasFormat(), context = shown && canvas.getContext('webgpu');
  if (context) context.configure({device, format, alphaMode: 'opaque'});
  // A canvas of WebGPU does not come on a screen that is drawn in software.
  const aside = shown ? null : device.createTexture({size: [canvas.width, canvas.height], format, usage: GPUTextureUsage.RENDER_ATTACHMENT});
  const surfaces = await Promise.all(field.files.map(async file => (await fetch(folder + file)).arrayBuffer()));
  const drawing = createVirtualGeometry(device, {surfaces, format});
  await drawing.ready();
  drawing.resize(canvas.width, canvas.height);
  drawing.stand(field.things);
  const four = v => [...v, 0], light = {sun: four(lights.sun), sunlight: four(lights.sunlight), above: four(lights.above), below: four(lights.below)};
  let before = null;
  return {
    name: 'this-3d, WebGPU',
    draw({eye, at}) {
      const view = virtualView({eye, at, fov: FOV, near: NEAR}, canvas.width, canvas.height), encoder = device.createCommandEncoder();
      drawing.draw(encoder, {...light, ...view, before: before ?? view.clip}, (aside ?? context.getCurrentTexture()).createView());
      before = view.clip;
      device.queue.submit([encoder.finish()]);
    },
    done: () => device.queue.onSubmittedWorkDone(),
    triangles: async () => (await drawing.tell()).triangles.reduce((a, b) => a + b, 0),
  };
}
