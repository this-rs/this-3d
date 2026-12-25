// What each of many ways through the world meets first: for the tests.
@group(0) @binding(0) var<storage, read> near: array<vec4<u32>>;
@group(0) @binding(1) var<storage, read> asked: array<array<vec4<f32>, 2>>;
@group(0) @binding(2) var<storage, read_write> told: array<vec4<u32>>;
fn near_four(at: u32) -> vec4<u32> {
  return near[at >> 2u];
}
fn near_word(at: u32) -> u32 {
  return near[at >> 2u][at & 3u];
}
@compute @workgroup_size(64)
fn probe(@builtin(global_invocation_id) id: vec3<u32>) {
  if (id.x >= arrayLength(&told)) {
    return;
  }
  let own = asked[id.x];
  let met = meets(own[0].xyz, own[1].xyz, own[0].w, own[1].w);
  told[id.x] = vec4<u32>(bitcast<u32>(met.far), met.lump, met.steps, u32(met.front));
}
