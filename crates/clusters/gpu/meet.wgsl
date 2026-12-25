// What a straight way through the world meets first.

struct Meeting {
  // How far along the way; which cluster of `near.wgsl`, or nobody; which of its triangles; and whether that shows its face.
  far: f32,
  lump: u32,
  triangle: u32,
  front: bool,
  // How many cells it went through.
  steps: u32,
}
const NOBODY = 0xffffffffu;

fn holds(level: u32, p: vec3<f32>) -> bool {
  let c = vec3<i32>(floor(p / cell_size(level))) - first_cell(level);
  return all(c >= vec3<i32>(0)) && all(c < vec3<i32>(CELLS));
}

struct Face {
  a: vec3<f32>,
  b: vec3<f32>,
  c: vec3<f32>,
}
fn face_at(at: u32) -> Face {
  let v = vec4<u32>(near_word(at), near_word(at + 1u), near_word(at + 2u), near_word(at + 3u));
  let low = vec4<f32>(v & vec4<u32>(0xffffu));
  let high = vec4<f32>(v >> vec4<u32>(16u));
  return Face(vec3<f32>(low.x, high.x, low.y), vec3<f32>(high.y, low.z, high.z), vec3<f32>(low.w, high.w, f32(near_word(at + 4u) & 0xffffu)));
}

// Some of the parts of a cluster, if they are nearer than what was met before. `least` is how far from the start something begins to
// count; what is met from behind counts from four times as far on, for a start may lie a little under what is told more coarsely.
fn meet_parts(lump: u32, parts_: u32, start: vec3<f32>, way: vec3<f32>, least: f32, before: Meeting) -> Meeting {
  var best = before;
  let at = lump_at(lump);
  let steps = 65535.0 / near_triple(at + 4u);
  let o = (start - near_triple(at)) * steps;
  let d = way * steps;
  let over = 1.0 / d;
  let many = near_word(at + 3u);
  let faces = faces_at(lump);
  var parts = parts_;
  while (parts != 0u) {
    let r = countTrailingZeros(parts);
    parts &= parts - 1u;
    let box = vec3<u32>(near_word(at + 16u + 3u * r), near_word(at + 17u + 3u * r), near_word(at + 18u + 3u * r));
    let a = (vec3<f32>(box & vec3<u32>(0xffffu)) - 0.5 - o) * over;
    let b = (vec3<f32>(box >> vec3<u32>(16u)) + 0.5 - o) * over;
    let enter = max(min(a, b), vec3<f32>(least));
    let leave = min(max(a, b), vec3<f32>(best.far));
    if (max(enter.x, max(enter.y, enter.z)) > min(leave.x, min(leave.y, leave.z))) {
      continue;
    }
    for (var t = 8u * r; t < min(8u * r + 8u, many); t++) {
      let face = face_at(faces + 5u * t);
      let e1 = face.b - face.a;
      let e2 = face.c - face.a;
      let p = cross(d, e2);
      let det = dot(e1, p);
      if (det == 0.0) {
        continue;
      }
      let s = (o - face.a) / det;
      let u = dot(s, p);
      let q = cross(s, e1);
      let v = dot(d, q);
      let far = dot(e2, q);
      if (min(u, min(v, 1.0 - u - v)) >= -1e-6 && far < best.far && far > select(4.0 * least, least, det > 0.0)) {
        best = Meeting(far, lump, t, det > 0.0, best.steps);
      }
    }
  }
  return best;
}

fn meets(start: vec3<f32>, to: vec3<f32>, least: f32, most: f32) -> Meeting {
  let way = select(to, vec3<f32>(1e-7), abs(to) < vec3<f32>(1e-7));
  let over = 1.0 / way;
  var best = Meeting(most, NOBODY, 0u, true, 0u);
  var t = 0.0;
  var level = 0u;
  // The last ones that were looked at: a cluster is in several cells, one after the other.
  var known = vec4<u32>(NOBODY);
  for (var k = 0u; k < 512u; k++) {
    let p = start + way * t;
    while (level > 0u && holds(level - 1u, p)) {
      level--;
    }
    while (level < NEAR_LEVELS && !holds(level, p)) {
      level++;
    }
    if (level == NEAR_LEVELS) {
      break;
    }
    best.steps++;
    let size = cell_size(level);
    let first = first_cell(level);
    let c = vec3<i32>(floor(p / size)) - first;
    let block = block_at(level, c);
    let filled = vec2<u32>(near_word(block), near_word(block + 1u));
    var from_ = vec3<f32>(first + (c & vec3<i32>(-4))) * size;
    var wide = 4.0 * size;
    if ((filled.x | filled.y) != 0u) {
      from_ = vec3<f32>(first + c) * size;
      wide = size;
      let bit = bit_in_block(c);
      if ((select(filled.x, filled.y, bit > 31u) & (1u << (bit & 31u))) != 0u) {
        var next = near_word(cell_at(level, c));
        while (next != 0u) {
          let at = note_at(next - 1u);
          next = near_word(at);
          let who = near_word(at + 1u);
          if (all(known != vec4<u32>(who))) {
            known = vec4<u32>(who, known.xyz);
            best = meet_parts(who & 0xffffu, who >> 16u, start, way, least, best);
          }
        }
      }
    }
    let out = max((from_ - start) * over, (from_ + wide - start) * over);
    let leave = min(out.x, min(out.y, out.z));
    // What was met further on than this cell may have something before it.
    if (best.far <= leave) {
      break;
    }
    t = max(t, leave) + 5e-4 * size;
  }
  return best;
}

// What a surface is across where it was met, on the side that the way came from.
fn across_at(it: Meeting, way: vec3<f32>) -> vec3<f32> {
  let size = near_triple(lump_at(it.lump) + 4u);
  let face = face_at(faces_at(it.lump) + 5u * it.triangle);
  let n = cross((face.b - face.a) * size, (face.c - face.a) * size);
  return normalize(select(-n, n, dot(n, way) < 0.0));
}
