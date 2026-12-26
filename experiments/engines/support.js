export const sorted = list => list.slice().sort((a, b) => a - b);

/** Does one thing after the other, four at a time. */
export const someAtATime = list => { const left = list.slice(); return Promise.all(Array.from({length: 4}, async () => { while (left.length) await left.shift()(); })); };

/** When all that a WebGL context was asked for is done. */
export const fence = gl => new Promise(done => {
  const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0), {port1, port2} = new MessageChannel();
  gl.flush();
  port1.onmessage = () => {
    if (gl.clientWaitSync(sync, 0, 0) === gl.TIMEOUT_EXPIRED) return port2.postMessage(0);
    gl.deleteSync(sync);
    port1.close();
    done();
  };
  port2.postMessage(0);
});

/** A canvas of WebGPU does not come on a screen that is drawn in software: there, an engine draws on a texture instead, that can be read. */
export function aside(canvas) {
  let own = null, texture = null;
  const real = canvas.getContext.bind(canvas), context = {canvas, getConfiguration: () => own, configure(how) { own = how; texture = null; }, unconfigure() { own = null; },
    getCurrentTexture() {
      if (texture?.width !== canvas.width || texture.height !== canvas.height) texture = own.device.createTexture({size: [canvas.width, canvas.height], format: own.format, viewFormats: own.viewFormats ?? [],
        usage: (own.usage ?? GPUTextureUsage.RENDER_ATTACHMENT) | GPUTextureUsage.COPY_SRC});
      return texture;
    }};
  canvas.getContext = (kind, ...rest) => kind === 'webgpu' ? context : real(kind, ...rest);
  return async () => {
    const {device, format} = own, {width, height} = texture, row = Math.ceil(width / 64) * 64, encoder = device.createCommandEncoder();
    const copy = device.createBuffer({size: 4 * row * height, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ}), out = new Uint8Array(4 * width * height), of = format.startsWith('bgra') ? [2, 1, 0, 3] : [0, 1, 2, 3];
    encoder.copyTextureToBuffer({texture}, {buffer: copy, bytesPerRow: 4 * row}, [width, height]);
    device.queue.submit([encoder.finish()]);
    await copy.mapAsync(GPUMapMode.READ);
    const from = new Uint8Array(copy.getMappedRange());
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) for (let c = 0; c < 4; c++) out[4 * (y * width + x) + c] = from[4 * (y * row + x) + of[c]];
    copy.destroy();
    return out;
  };
}
