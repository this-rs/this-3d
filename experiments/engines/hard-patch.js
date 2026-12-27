  // Probe only: what moves is drawn into its pages by the drawing circuit, texel by texel into the same buffer as before.
  let circuit = null;
  function byCircuit(encoder, compute) {
    if (!circuit) {
      const shapes = modules['common.wgsl'] + modules['sun.wgsl'] + `
struct Count { groups: vec3<u32>, many: u32, first: u32, room: u32, late: u32, spare: u32 }
struct Cast { low: vec3<f32>, how: u32, at: u32, corners: u32, page: u32, kind: u32, front: mat3x4<f32> }
const TEXELS = 16384u;
const TARGET = vec2<f32>(4096.0, 3072.0);
@group(1) @binding(0) var<storage, read> casts: array<Cast>;
@group(1) @binding(1) var<storage, read> now: Count;
struct Out {
  @builtin(position) at: vec4<f32>,
  @location(0) @interpolate(linear) h: f32,
  @location(1) @interpolate(flat) page: u32,
  @location(2) @interpolate(flat) kind: u32,
  @location(3) @interpolate(flat) origin: vec2<u32>,
}
@vertex
fn corner(@builtin(vertex_index) k: u32, @builtin(instance_index) i: u32) -> Out {
  var out: Out;
  let cast_ = casts[now.first + i];
  if ((cast_.page >> 31u) == 0u) {
    return out;
  }
  let own = Drawn(cast_.low, cast_.how, cast_.at, cast_.corners, cast_.kind >> 2u, 0u, 0.0, 0.0, vec2<i32>(0), 0.0, 0u, 0u, 0u);
  let t = k / 3u;
  if (t >= triangles_of(own.how)) {
    return out;
  }
  let spot = vec4<f32>(carried(own, corners_of(own, t)[k % 3u]), 1.0) * cast_.front;
  let q = (cast_.page >> 13u) & 0x3ffffu;
  out.origin = vec2<u32>(q % 32u, q / 32u) * 128u;
  out.page = cast_.page;
  out.kind = cast_.kind;
  let origin = vec2<f32>(out.origin);
  if ((cast_.kind & 2u) == 0u) {
    let p = (origin + spot.xy) / TARGET;
    out.at = vec4<f32>(p.x * 2.0 - 1.0, 1.0 - p.y * 2.0, 0.5, 1.0);
    out.h = spot.z;
  } else {
    let p = (origin * spot.z + spot.xy) / TARGET;
    out.at = vec4<f32>(p.x * 2.0 - spot.z, spot.z - p.y * 2.0, spot.z - TOO_NEAR, spot.z);
    out.h = 1.0 / spot.z;
  }
  return out;
}
@group(1) @binding(2) var<storage, read_write> aside: array<atomic<u32>>;
@fragment
fn keep(it: Out, @builtin(front_facing) front: bool) {
  if ((it.kind & 1u) != 0u && !front) {
    discard;
  }
  let at = vec2<i32>(it.at.xy) - vec2<i32>(it.origin);
  if (any(at < vec2<i32>(0)) || any(at >= vec2<i32>(128))) {
    discard;
  }
  let told = select(height_of(it.h), bitcast<u32>(it.h), (it.kind & 2u) != 0u);
  let slot = ((it.page >> 13u) & 0x3ffffu) + 1u;
  atomicMax(&aside[slot * TEXELS + u32(at.y) * 128u + u32(at.x)], told);
  let square = vec2<u32>(at) >> vec2<u32>(4u);
  let k = square.y * 8u + square.x;
  let word = 4u * (it.page & 0x1fffu) + (k >> 5u);
  let bit = 1u << (k & 31u);
  if ((atomicLoad(&aside[word]) & bit) == 0u) {
    atomicOr(&aside[word], bit);
  }
}`;
      const count = `
@group(0) @binding(0) var<storage, read> now: array<u32, 8>;
@group(0) @binding(1) var<storage, read_write> args: array<u32, 4>;
@compute @workgroup_size(1)
fn count() {
  args = array<u32, 4>(384u, min(now[3], now[5]), 0u, 0u);
}`;
      const module = device.createShaderModule({label: 'probe circuit', code: shapes});
      const layout = (entries, visibility) => entries.map(([binding, type]) => ({binding, visibility: visibility(binding), buffer: {type}}));
      const own = device.createBindGroupLayout({entries: layout([[0, 'read-only-storage'], [1, 'read-only-storage'], [2, 'storage']], binding => binding < 2 ? GPUShaderStage.VERTEX : GPUShaderStage.FRAGMENT)});
      const pipeline = device.createRenderPipeline({layout: device.createPipelineLayout({bindGroupLayouts: [common, own]}),
        vertex: {module, entryPoint: 'corner'}, fragment: {module, entryPoint: 'keep', targets: []},
        primitive: {topology: 'triangle-list', cullMode: 'none', frontFace: 'cw'},
        depthStencil: {format: 'depth16unorm', depthWriteEnabled: false, depthCompare: 'always'}});
      const depth = device.createTexture({size: [4096, 3072], format: 'depth16unorm', usage: GPUTextureUsage.RENDER_ATTACHMENT});
      const args = device.createBuffer({size: 16, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.INDIRECT});
      const counting = device.createComputePipeline({layout: 'auto', compute: {module: device.createShaderModule({code: count}), entryPoint: 'count'}});
      circuit = {pipeline, view: depth.createView(), args, counting, own};
    }
    const counted = device.createBindGroup({layout: circuit.counting.getBindGroupLayout(0), entries: [
      {binding: 0, resource: {buffer: buffers.casting, size: 32}}, {binding: 1, resource: {buffer: circuit.args}}]});
    compute.setPipeline(circuit.counting);
    compute.setBindGroup(0, counted);
    compute.dispatchWorkgroups(1);
    compute.end();
    const render = encoder.beginRenderPass({colorAttachments: [], depthStencilAttachment: {view: circuit.view, depthClearValue: 0, depthLoadOp: 'clear', depthStoreOp: 'discard'}});
    render.setPipeline(circuit.pipeline);
    render.setBindGroup(0, shared);
    render.setBindGroup(1, device.createBindGroup({layout: circuit.own, entries: [
      {binding: 0, resource: {buffer: buffers.casts}}, {binding: 1, resource: {buffer: buffers.casting, size: 32}}, {binding: 2, resource: {buffer: buffers.aside}}]}));
    render.drawIndirect(circuit.args, 0);
    render.end();
    const after = encoder.beginComputePass();
    after.setBindGroup(0, shared);
    return after;
  }

