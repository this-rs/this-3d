  // Probe only: all that casts, drawn once more by the drawing circuit of the graphics processor, into a depth of its own.
  let hard = null;
  function byHardware(encoder) {
    if (!hard) {
      const code = modules['common.wgsl'] + `
struct Count { groups: vec3<u32>, many: u32, first: u32, room: u32, late: u32, spare: u32 }
struct Cast { low: vec3<f32>, how: u32, at: u32, corners: u32, page: u32, kind: u32, front: mat3x4<f32> }
@group(1) @binding(0) var<storage, read> casts: array<Cast>;
@group(1) @binding(1) var<storage, read> now: Count;
struct Out { @builtin(position) at: vec4<f32>, @location(0) on: vec2<f32> }
@vertex
fn corner(@builtin(vertex_index) k: u32, @builtin(instance_index) i: u32) -> Out {
  if (i >= min(now.many, now.room)) {
    return Out(vec4<f32>(0.0, 0.0, 0.0, 1.0), vec2<f32>(0.0));
  }
  let cast_ = casts[now.first + i];
  let own = Drawn(cast_.low, cast_.how, cast_.at, cast_.corners, cast_.kind >> 2u, 0u, 0.0, 0.0, vec2<i32>(0), 0.0, 0u, 0u, 0u);
  let t = k / 3u;
  if (t >= triangles_of(own.how)) {
    return Out(vec4<f32>(0.0, 0.0, 0.0, 1.0), vec2<f32>(0.0));
  }
  let v = corners_of(own, t)[k % 3u];
  let spot = vec4<f32>(carried(own, v), 1.0) * cast_.front;
  let page = (cast_.page & 0x1fffu) % 1024u;
  let origin = vec2<f32>(f32(page % 32u), f32(page / 32u)) * 128.0;
  let p = (origin + spot.xy) / 4096.0;
  return Out(vec4<f32>(p.x * 2.0 - 1.0, 1.0 - p.y * 2.0, clamp(spot.z * 0.01 + 0.5, 0.0, 1.0), 1.0), spot.xy);
}
@fragment
fn keep(it: Out) {
  if (any(it.on < vec2<f32>(0.0)) || any(it.on > vec2<f32>(128.0))) {
    discard;
  }
}`;
      const module = device.createShaderModule({label: 'probe raster', code});
      const own = device.createBindGroupLayout({entries: [0, 1].map(binding => ({binding, visibility: GPUShaderStage.VERTEX, buffer: {type: 'read-only-storage'}}))});
      const pipeline = device.createRenderPipeline({layout: device.createPipelineLayout({bindGroupLayouts: [common, own]}),
        vertex: {module, entryPoint: 'corner'}, fragment: {module, entryPoint: 'keep', targets: []},
        primitive: {topology: 'triangle-list', cullMode: 'back', frontFace: 'cw'},
        depthStencil: {format: 'depth32float', depthWriteEnabled: true, depthCompare: 'greater'}});
      const depth = device.createTexture({size: [4096, 4096], format: 'depth32float', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC});
      hard = {pipeline, depth, view: depth.createView(), group: device.createBindGroup({layout: own, entries: [
        {binding: 0, resource: {buffer: buffers.casts}}, {binding: 1, resource: {buffer: buffers.casting, size: 32}}]})};
    }
    const render = encoder.beginRenderPass({colorAttachments: [], depthStencilAttachment: {view: hard.view, depthClearValue: 0, depthLoadOp: 'clear', depthStoreOp: 'store'}});
    render.setPipeline(hard.pipeline);
    render.setBindGroup(0, shared);
    render.setBindGroup(1, hard.group);
    render.draw(384, 10240);
    render.end();
  }

  // Probe only: how many texels the last drawing by hardware left something on.
  async function probeHard() {
    const copy = device.createBuffer({size: 4096 * 4096 * 4, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST});
    const encoder = device.createCommandEncoder();
    encoder.copyTextureToBuffer({texture: hard.depth, aspect: 'depth-only'}, {buffer: copy, bytesPerRow: 16384}, [4096, 4096]);
    device.queue.submit([encoder.finish()]);
    await copy.mapAsync(GPUMapMode.READ);
    const lit = new Float32Array(copy.getMappedRange()).reduce((all, v) => all + (v > 0), 0);
    copy.destroy();
    return lit;
  }

  /** Writes a frame of `view` into `encoder`, that ends on `screen`.
