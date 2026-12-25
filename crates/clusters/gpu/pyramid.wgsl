// How far one sees through each box of the screen: the furthest of what was drawn in it, for boxes of two pixels, of four, and
// so on, one level after the other. What is further than that is hidden.

@group(1) @binding(0) var depth: texture_depth_2d;
@group(1) @binding(1) var<storage, read_write> pyramid: array<f32>;

var<workgroup> own: array<f32, 256>;

fn size_of(level: u32) -> vec2<u32> {
  return (view.size + (1u << level) - 1u) >> vec2<u32>(level);
}
fn start_of(level: u32) -> u32 {
  var at = 0u;
  for (var k = 1u; k < level; k++) {
    let size = size_of(k);
    at += size.x * size.y;
  }
  return at;
}

// Beside the screen there is nothing to see: what is there hides all.
const NEAREST = 1.0;

fn reduce(group: vec2<u32>, local: vec2<u32>, first: u32, value: f32) {
  let at = group * 16u + local;
  var size = size_of(first);
  var start = start_of(first);
  own[local.y * 16u + local.x] = value;
  if (all(at < size)) {
    pyramid[start + at.y * size.x + at.x] = value;
  }
  // Four become one, on the spot of the first of them.
  for (var k = 1u; k <= 4u; k++) {
    workgroupBarrier();
    start += size.x * size.y;
    size = (size + 1u) / 2u;
    let apart = 1u << (k - 1u);
    if (all((local & vec2<u32>(2u * apart - 1u)) == vec2<u32>(0u))) {
      let i = local.y * 16u + local.x;
      let least = min(min(own[i], own[i + apart]), min(own[i + 16u * apart], own[i + 17u * apart]));
      own[i] = least;
      let up = at >> vec2<u32>(k);
      if (all(up < size)) {
        pyramid[start + up.y * size.x + up.x] = least;
      }
    }
  }
}

@compute @workgroup_size(16, 16)
fn fine(@builtin(workgroup_id) group: vec3<u32>, @builtin(local_invocation_id) local: vec3<u32>) {
  let at = (group.xy * 16u + local.xy) * 2u;
  var least = NEAREST;
  for (var k = 0u; k < 4u; k++) {
    let p = at + vec2<u32>(k & 1u, k >> 1u);
    if (all(p < view.size)) {
      least = min(least, textureLoad(depth, p, 0));
    }
  }
  reduce(group.xy, local.xy, 1u, least);
}

// From the fifth level, whose boxes are of 32 pixels, to the tenth.
@compute @workgroup_size(16, 16)
fn coarse(@builtin(workgroup_id) group: vec3<u32>, @builtin(local_invocation_id) local: vec3<u32>) {
  let at = (group.xy * 16u + local.xy) * 2u;
  let size = size_of(5u);
  let start = start_of(5u);
  var least = NEAREST;
  for (var k = 0u; k < 4u; k++) {
    let p = at + vec2<u32>(k & 1u, k >> 1u);
    if (all(p < size)) {
      least = min(least, pyramid[start + p.y * size.x + p.x]);
    }
  }
  reduce(group.xy, local.xy, 6u, least);
}
