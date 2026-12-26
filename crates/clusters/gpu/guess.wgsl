// What the pixels of a frame found out about its lamps, for the next one: each of them looked for one, and says which, and how much of it
// got there.

@group(1) @binding(0) var light: texture_2d<f32>;
@group(1) @binding(1) var<storage, read_write> lamps: array<u32>;
fn lamp_word(at: u32) -> u32 {
  return lamps[at];
}
fn lamp_four(at: u32) -> vec4<u32> {
  return vec4<u32>(lamp_word(at), lamp_word(at + 1u), lamp_word(at + 2u), lamp_word(at + 3u));
}

// For how many looks counts what was known before.
const KEPT = 4.0;
// For each lamp how many looked for it, in the upper half, and how much of it they found, all together.
var<workgroup> found: array<atomic<u32>, 576>;

@compute @workgroup_size(16, 16)
fn learn(@builtin(workgroup_id) block: vec3<u32>, @builtin(local_invocation_id) local: vec3<u32>, @builtin(local_invocation_index) k: u32) {
  let side = side_of_block();
  // Of a large block so many of its pixels tell of it, and of a small one all of them.
  let step = max(side / 16u, 1u);
  let pixel = block.xy * side + local.xy * step;
  if (all(local.xy * step < vec2<u32>(side)) && all(pixel < view.size)) {
    let told = bitcast<u32>(textureLoad(light, pixel, 0).a);
    if (told != 0u) {
      atomicAdd(&found[(told >> 13u) & 1023u], 0x10000u + (told >> 23u) - 113u);
    }
  }
  workgroupBarrier();
  if (k >= lamp_room() / 4u || any(block.xy * side >= view.size)) {
    return;
  }
  let at = guesses_at(block.xy) + k;
  let before = lamps[at];
  let is_new = (view.flags & KNOWN) == 0u;
  var now = 0u;
  for (var i = 0u; i < 4u; i++) {
    let one = atomicLoad(&found[4u * k + i]);
    let old = select(f32((before >> (8u * i)) & 255u), 127.5, is_new);
    let many = f32(one >> 16u);
    let all_ = f32(one & 0xffffu) * 255.0 / 29.0;
    let weight = select(KEPT, 1.0, is_new);
    // What is all or nothing is told so, and comes no nearer and nearer to it.
    let new_ = (old * weight + all_) / (weight + many);
    let end = select(select(new_, 0.0, new_ < 4.0 && all_ == 0.0), 255.0, new_ > 251.0 && all_ >= 255.0 * many - 0.5);
    now |= u32(select(old, end, many > 0.0) + 0.5) << (8u * i);
  }
  lamps[at] = now;
}
