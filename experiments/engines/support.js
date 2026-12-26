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

const WORK = `
@group(0) @binding(0) var<storage, read> from_: array<u32>;
@group(0) @binding(1) var<storage, read_write> to: array<u32>;
@compute @workgroup_size(64) fn work(@builtin(global_invocation_id) id: vec3<u32>) {
  let own = id.y * 65536u + id.x;
  var x = own * 0x9e3779b1u;
  var y = f32(own & 1023u);
  for (var k = 0u; k < 40u; k++) {
    x = from_[(x ^ (x >> 15u)) & 0xfffffu] * 0x85ebca6bu + k;
    y = sqrt(y * y + f32(x & 255u)) * 0.98 + fract(y * 0.31);
  }
  to[own] = x ^ bitcast<u32>(y);
}`;
/**
 * How long the graphics processor takes just now for work that is always the same, in ms: numbers that are looked up all over a buffer, and worked with. A virtual
 * machine shares it with others, and for minutes whatever is measured there may take twice as long: what was measured beside such a number is not to be
 * held to what was not. Null where a page has no WebGPU.
 */
export async function gauge() {
  const adapter = await navigator.gpu?.requestAdapter({powerPreference: 'high-performance'}), device = await adapter?.requestDevice();
  if (!device) return null;
  const long = 1 << 20, buffers = [0, 1].map(() => device.createBuffer({size: 4 * long, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST}));
  device.queue.writeBuffer(buffers[0], 0, Uint32Array.from({length: long}, (_, k) => Math.imul(k ^ k >>> 7, 0x9e3779b1)));
  const pipeline = await device.createComputePipelineAsync({layout: 'auto', compute: {module: device.createShaderModule({code: WORK}), entryPoint: 'work'}});
  const group = device.createBindGroup({layout: pipeline.getBindGroupLayout(0), entries: buffers.map((buffer, binding) => ({binding, resource: {buffer}}))}), times = [];
  for (let k = 0; k < 24; k++) {
    const encoder = device.createCommandEncoder(), pass = encoder.beginComputePass(), began = performance.now();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, group);
    pass.dispatchWorkgroups(1024, long / 65536);
    pass.end();
    device.queue.submit([encoder.finish()]);
    await device.queue.onSubmittedWorkDone();
    // It takes some of them until it goes as fast as it can.
    if (k >= 8) times.push(performance.now() - began);
  }
  device.destroy();
  return Number(sorted(times)[times.length >> 1].toFixed(2));
}
