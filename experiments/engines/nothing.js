import {fence} from './scene.js';

/** A screen of one colour: what the clock tells of a frame in which there is nothing to do. */
export async function open(canvas, data, batches, {webgpu, shown}) {
  if (!webgpu) {
    const gl = canvas.getContext('webgl2');
    return {name: 'Nothing, WebGL', draw() { gl.clear(gl.COLOR_BUFFER_BIT); }, done: () => fence(gl)};
  }
  const adapter = await navigator.gpu.requestAdapter(), device = await adapter.requestDevice(), format = navigator.gpu.getPreferredCanvasFormat();
  const context = shown && canvas.getContext('webgpu');
  if (context) context.configure({device, format, alphaMode: 'opaque'});
  const aside = shown ? null : device.createTexture({size: [canvas.width, canvas.height], format, usage: GPUTextureUsage.RENDER_ATTACHMENT});
  return {
    name: 'Nothing, WebGPU',
    draw() {
      const encoder = device.createCommandEncoder();
      encoder.beginRenderPass({colorAttachments: [{view: (aside ?? context.getCurrentTexture()).createView(), loadOp: 'clear', storeOp: 'store'}]}).end();
      device.queue.submit([encoder.finish()]);
    },
    done: () => device.queue.onSubmittedWorkDone(),
  };
}
