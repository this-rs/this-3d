// What came of this frame is mixed with what each cell knew. One that nobody has asked for in some time gives its room away.
const LONG_KNOWN = 512.0;
const SHORT_KNOWN = 64.0;
@compute @workgroup_size(64)
fn settle_cells(@builtin(global_invocation_id) id: vec3<u32>) {
  if (id.x < BLOCKS_ROOM / 4u) {
    // Told to those who go on from the frames before: the share that has changed, of four blocks.
    var sum = vec4<f32>(0.0);
    var all_ = vec4<f32>(0.0);
    for (var k = 0u; k < 4u; k++) {
      sum[k] = f32(atomicExchange(&cells[STIR + 8u * id.x + 2u * k], 0u));
      all_[k] = f32(atomicExchange(&cells[STIR + 8u * id.x + 2u * k + 1u], 0u));
    }
    put_four(STIR_AT + 4u * id.x, bitcast<vec4<u32>>(select(vec4<f32>(0.0), sum / max(all_, vec4<f32>(1.0)), all_ > vec4<f32>(0.0))));
  }
  if (id.x == 0u) {
    let sum = f32(atomicExchange(&cells[STIR_ALL], 0u));
    let all = f32(atomicExchange(&cells[STIR_ALL + 1u], 0u));
    let before = select(1.0, glow_number(UNREST_AT), (view.flags & KNOWN) != 0u);
    put_word(UNREST_AT, bitcast<u32>(max(0.92 * before, sum / max(all, 1.0))));
  }
  let at = OF_CELL * id.x;
  if (id.x >= CELLS_ROOM || atomicLoad(&cells[at]) == 0u) {
    return;
  }
  if (view.count - atomicLoad(&cells[at + 5u]) > 120u) {
    for (var k = 0u; k < OF_CELL; k++) {
      atomicStore(&cells[at + k], 0u);
    }
    return;
  }
  if (atomicLoad(&cells[at + 10u]) == 2u) {
    atomicStore(&cells[at + 10u], 3u);
  }
  let many = f32(atomicExchange(&cells[at + 9u], 0u)) / 8.0;
  if (many == 0.0) {
    return;
  }
  let long = mix(LONG_KNOWN, SHORT_KNOWN, smoothstep(0.0, 0.05, glow_number(UNREST_AT)));
  let known = min(bitcast<f32>(atomicLoad(&cells[at + 4u])), long);
  for (var k = 0u; k < 3u; k++) {
    let now = f32(atomicExchange(&cells[at + 6u + k], 0u)) / 4096.0 / many;
    let old = bitcast<f32>(atomicLoad(&cells[at + 1u + k]));
    // What came of late counts for more, and what came first, when nobody knew much, soon for next to nothing.
    atomicStore(&cells[at + 1u + k], bitcast<u32>(mix(old, now, 2.0 * many / (2.0 * many + known))));
  }
  atomicStore(&cells[at + 4u], bitcast<u32>(known + many));
}

// And from where light came to each part of the world. One that nobody has asked for in some time gives its room away.
const REMEMBERED = 60u;
@compute @workgroup_size(64)
fn settle_guides(@builtin(workgroup_id) group: vec3<u32>, @builtin(local_invocation_index) local: u32) {
  let named = GUIDE_NAMES + 2u * group.x;
  let gone = atomicLoad(&cells[named]) != 0u && view.count - atomicLoad(&cells[named + 1u]) > REMEMBERED;
  workgroupBarrier();
  if (gone) {
    put_word(GUIDE_AT + GUIDE * group.x + local, 0u);
    if (local == 0u) {
      atomicStore(&cells[named], 0u);
    }
    return;
  }
  let own = GUIDE_SUMS + 2u * (GUIDE * group.x + local);
  let counts = f32(atomicLoad(&cells[own + 1u]));
  if (counts == 0.0) {
    return;
  }
  let sum = f32(atomicExchange(&cells[own], 0u));
  atomicStore(&cells[own + 1u], 0u);
  let at = GUIDE_AT + GUIDE * group.x + local;
  let told = unpack2x16float(glow_word(at));
  let many = min(told.y + counts / 8.0, LATELY);
  put_word(at, pack2x16float(vec2<f32>(mix(told.x, sum / 512.0 / counts, min(counts / 8.0 / many, 1.0)), many)));
}
