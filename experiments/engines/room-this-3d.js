import {createVirtualGeometry, virtualView} from '../../web/src/virtual-geometry.js';

/** This engine. */
export async function open(canvas, room, {folder, bounced, near = 4096}) {
  const adapter = await navigator.gpu.requestAdapter({powerPreference: 'high-performance'});
  const {maxStorageBufferBindingSize, maxBufferSize, maxStorageBuffersPerShaderStage} = adapter.limits;
  const device = await adapter.requestDevice({requiredLimits: {maxStorageBufferBindingSize, maxBufferSize, maxStorageBuffersPerShaderStage}});
  const format = navigator.gpu.getPreferredCanvasFormat(), context = canvas.getContext('webgpu');
  context.configure({device, format, alphaMode: 'opaque'});
  const surfaces = await Promise.all(room.parts.map(async ({file}) => (await fetch(folder + file)).arrayBuffer()));
  const drawing = createVirtualGeometry(device, {surfaces, format, rooms: {near}});
  await drawing.ready();
  drawing.resize(canvas.width, canvas.height);
  drawing.make(room.parts.map(({color}) => ({baseColor: color, roughness: 1})));
  drawing.stand(room.parts.map(({rows}, k) => ({surface: k, rows, matter: k})));
  const four = v => [...v, 0], light = {sun: four(room.sun), sunlight: four(room.sunlight), above: four(room.above), below: four(room.below), environment: {}};
  const view = virtualView({eye: room.eye, at: room.at, fov: room.fov, near: room.near}, canvas.width, canvas.height);
  let cut = false;
  return {
    name: 'this-3d, WebGPU',
    // As if nothing had been seen before.
    forget() { cut = true; },
    draw() {
      const encoder = device.createCommandEncoder();
      drawing.draw(encoder, {...light, ...view, shadow: true, steady: true, bounced, cut}, context.getCurrentTexture().createView());
      cut = false;
      device.queue.submit([encoder.finish()]);
    },
    done: () => device.queue.onSubmittedWorkDone(),
  };
}
