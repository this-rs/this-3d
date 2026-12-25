// Which lamps may light something in each part of the view: a bit for each. A part is as good as a box, along the axes of the view.

@group(1) @binding(0) var<storage, read_write> lamps: array<u32>;
fn lamp_word(at: u32) -> u32 {
  return lamps[at];
}
fn lamp_four(at: u32) -> vec4<u32> {
  return vec4<u32>(lamp_word(at), lamp_word(at + 1u), lamp_word(at + 2u), lamp_word(at + 3u));
}

@compute @workgroup_size(64)
fn share_lamps(@builtin(global_invocation_id) id: vec3<u32>) {
  if (id.x >= PARTS.x * PARTS.y * PARTS.z || lamp_count() == 0u) {
    return;
  }
  if (id.x == 0u) {
    var side = 16u;
    var across = (view.size + 15u) / 16u;
    while (across.x * across.y > MOST_BLOCKS) {
      side *= 2u;
      across = (view.size + side - 1u) / side;
    }
    lamps[2] = side;
    lamps[3] = across.x;
  }
  let own = vec3<u32>(id.x % PARTS.x, id.x / PARTS.x % PARTS.y, id.x / (PARTS.x * PARTS.y));
  // Of the screen, a pixel more on each side: a frame may be put aside by half of one.
  let more = 1.0 / vec2<f32>(view.size);
  let a = vec2<f32>(own.xy) / vec2<f32>(PARTS.xy) - more;
  let b = vec2<f32>(own.xy + 1u) / vec2<f32>(PARTS.xy) + more;
  let near = far_of(own.z) * 0.9999;
  let far = select(far_of(own.z + 1u) * 1.0001, 1e18, own.z + 1u == PARTS.z);
  // The axes of the view, and how far to the side one sees for each metre ahead.
  let x = vec3<f32>(view.clip[0].x, view.clip[1].x, view.clip[2].x);
  let y = vec3<f32>(view.clip[0].y, view.clip[1].y, view.clip[2].y);
  let z = vec3<f32>(view.clip[0].w, view.clip[1].w, view.clip[2].w);
  let ahead = x - z * dot(x, z);
  let above = y - z * dot(y, z);
  let left = (a.x * 2.0 - 1.0 - dot(x, z)) / length(ahead);
  let right = (b.x * 2.0 - 1.0 - dot(x, z)) / length(ahead);
  let top = (1.0 - 2.0 * a.y - dot(y, z)) / length(above);
  let bottom = (1.0 - 2.0 * b.y - dot(y, z)) / length(above);
  let low = vec3<f32>(min(left * near, left * far), min(bottom * near, bottom * far), near);
  let high = vec3<f32>(max(right * near, right * far), max(top * near, top * far), far);
  let words = lamp_room() / 32u;
  for (var w = 0u; w < words; w++) {
    var bits = 0u;
    for (var k = 32u * w; k < min(32u * w + 32u, lamp_count()); k++) {
      let lamp = lamp_of(k);
      let to = lamp.at - view.eye;
      let there = vec3<f32>(dot(to, normalize(ahead)), dot(to, normalize(above)), dot(to, z));
      let off = there - clamp(there, low, high);
      if (dot(off, off) <= lamp.reach * lamp.reach) {
        bits |= 1u << (k % 32u);
      }
    }
    lamps[part_at(id.x) + w] = bits;
  }
}
