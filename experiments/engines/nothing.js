import {fence} from './support.js';

/** A screen of one colour: what the clock tells of a frame in which there is nothing to do. */
export async function open(canvas, data, batches, {webgpu}) {
  if (!webgpu) {
    const gl = canvas.getContext('webgl2');
    return {name: 'Nothing, WebGL', draw() { gl.clear(gl.COLOR_BUFFER_BIT); }, done: () => fence(gl)};
  }
  const adapter = await navigator.gpu.requestAdapter(), device = await adapter.requestDevice(), format = navigator.gpu.getPreferredCanvasFormat();
  const context = canvas.getContext('webgpu');
  context.configure({device, format, alphaMode: 'opaque'});
  return {
    name: 'Nothing, WebGPU',
    draw() {
      const encoder = device.createCommandEncoder();
      encoder.beginRenderPass({colorAttachments: [{view: context.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store'}]}).end();
      device.queue.submit([encoder.finish()]);
    },
    done: () => device.queue.onSubmittedWorkDone(),
  };
}
