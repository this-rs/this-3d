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

// Which of four boxes a way goes through before it has come as far as something: `o` and `over` are where it starts and one divided by how
// it goes, in the steps of the boxes.
fn boxes_met(low: vec4<u32>, high: vec4<u32>, o: vec3<f32>, over: vec3<f32>, least: f32, most: f32) -> u32 {
  let ax = (unpack4x8unorm(low.x) - o.x) * over.x;
  let ay = (unpack4x8unorm(low.y) - o.y) * over.y;
  let az = (unpack4x8unorm(low.z) - o.z) * over.z;
  let bx = (unpack4x8unorm(low.w) - o.x) * over.x;
  let by = (unpack4x8unorm(high.x) - o.y) * over.y;
  let bz = (unpack4x8unorm(high.y) - o.z) * over.z;
  let enter = max(max(min(ax, bx), min(ay, by)), max(min(az, bz), vec4<f32>(least)));
  let leave = min(min(max(ax, bx), max(ay, by)), min(max(az, bz), vec4<f32>(most)));
  return dot(select(vec4<u32>(0u), vec4<u32>(1u, 2u, 4u, 8u), enter <= leave), vec4<u32>(1u));
}
// A triangle, if it is nearer than what was met before.
fn nearer(before: Meeting, told: vec4<u32>, o: vec3<f32>, d: vec3<f32>, least: f32, lump: u32, triangle: u32) -> Meeting {
  let face = face_at(told);
  let e1 = face.b - face.a;
  let e2 = face.c - face.a;
  let p = cross(d, e2);
  let det = dot(e1, p);
  let s = (o - face.a) / det;
  let u = dot(s, p);
  let q = cross(s, e1);
  let v = dot(d, q);
  let far = dot(e2, q);
  // Nothing is so of a way that lies in the plane of a triangle, nor of one that is none: it does not meet it.
  if (min(u, min(v, 1.0 - u - v)) >= -1e-6 && far < before.far && far > select(4.0 * least, least, det > 0.0)) {
    return Meeting(far, lump, triangle, det > 0.0, before.steps);
  }
  return before;
}

// Everybody goes one way each, and many go side by side: they do the same thing at a time, or wait for one another. And to wait for what
// is read takes longer than all else. So a turn has a step to the next cell for those who are done with theirs, a cluster for those who
// have none, and eight triangles for those who have some that lie on their way; and each of these reads all that it needs at once.
//
// `least` is how far from the start something begins to count; what is met from behind counts from four times as far on, for a start may
// lie a little under what is told more coarsely.
fn meets(start: vec3<f32>, to: vec3<f32>, least: f32, most: f32) -> Meeting {
  let way = select(to, vec3<f32>(1e-7), abs(to) < vec3<f32>(1e-7));
  let over = 1.0 / way;
  let eye = bitcast<vec3<f32>>(near_four(NEAR_EYE).xyz);
  let room = near_word(NEAR_ROOM);
  let notes = LUMPS + LUMP * room;
  let triangles = notes + NOTES * room;
  // Beyond the box that holds all there is nothing.
  let low = vec3<f32>(near_four(NEAR_LOW).xyz) / 64.0 - FAR_UNDER;
  let high = vec3<f32>(near_four(NEAR_HIGH).xyz) / 64.0 - FAR_UNDER;
  let ends = max((low - start) * over, (high - start) * over);
  var best = Meeting(min(most, min(ends.x, min(ends.y, ends.z)) + 0.01), NOBODY, 0u, true, 0u);
  // How far it has come, and in which level that is; what is left of the list of its cell; and of the cluster that it had from there the
  // parts that it goes through and that are left, and the way as the steps of its triangles have it.
  var t = 0.0;
  var level = 0u;
  var next = 0u;
  var parts = 0u;
  var lump = 0u;
  var o = vec3<f32>(0.0);
  var d = vec3<f32>(1.0);
  // The last ones that were looked at: a cluster is in several cells, one after the other.
  var known = vec4<u32>(NOBODY);
  for (var turn = 0u; turn < 4096u; turn++) {
    if ((parts | next) == 0u) {
      // What was met further on than the last cell may have something before it.
      if (t >= best.far) {
        break;
      }
      let p = start + way * t;
      // The finest level that has the place: from one step to the next it is mostly the same.
      let finer = max(level, 1u) - 1u;
      let first_ = first_cell(finer, eye);
      let c_ = vec3<i32>(floor(p / cell_size(finer))) - first_;
      if (level > 0u && all(c_ >= vec3<i32>(0)) && all(c_ < vec3<i32>(CELLS))) {
        level--;
        continue;
      }
      let size = cell_size(level);
      let first = first_cell(level, eye);
      let c = vec3<i32>(floor(p / size)) - first;
      if (any(c < vec3<i32>(0)) || any(c >= vec3<i32>(CELLS))) {
        level++;
        if (level == NEAR_LEVELS) {
          break;
        }
        continue;
      }
      best.steps++;
      let block = near_four(block_at(level, c));
      let head = near_word(cell_at(level, c));
      let filled = select(block.xy, block.zw, (block_at(level, c) & 2u) != 0u);
      let alone = (filled.x | filled.y) != 0u;
      let from_ = vec3<f32>(first + select(c & vec3<i32>(-4), c, alone)) * size;
      let wide = select(4.0 * size, size, alone);
      let out = max((from_ - start) * over, (from_ + wide - start) * over);
      t = max(t, min(out.x, min(out.y, out.z))) + 5e-4 * size;
      next = head;
    }
    if (parts == 0u && next != 0u) {
      let at = notes + 2u * (next - 1u);
      let two = near_four(at);
      let note = select(two.xy, two.zw, (at & 2u) != 0u);
      next = note.x;
      if (all(known != vec4<u32>(note.y))) {
        known = vec4<u32>(note.y, known.xyz);
        lump = note.y & 0xffffu;
        let own = LUMPS + LUMP * lump;
        let corner = near_four(own);
        let size = near_four(own + 4u);
        let a = near_four(own + LUMP_BOXES);
        let a_ = near_four(own + LUMP_BOXES + 4u);
        let b = near_four(own + LUMP_BOXES + 8u);
        let b_ = near_four(own + LUMP_BOXES + 12u);
        let c = near_four(own + LUMP_BOXES + 16u);
        let c_ = near_four(own + LUMP_BOXES + 20u);
        let e = near_four(own + LUMP_BOXES + 24u);
        let e_ = near_four(own + LUMP_BOXES + 28u);
        o = (start - bitcast<vec3<f32>>(corner.xyz)) / bitcast<vec3<f32>>(size.xyz);
        d = way / bitcast<vec3<f32>>(size.xyz);
        let back = 1.0 / d;
        parts = (note.y >> 16u) & (boxes_met(a, a_, o, back, least, best.far) | (boxes_met(b, b_, o, back, least, best.far) << 4u)
          | (boxes_met(c, c_, o, back, least, best.far) << 8u) | (boxes_met(e, e_, o, back, least, best.far) << 12u));
        o *= FINE_STEPS;
        d *= FINE_STEPS;
      }
    }
    if (parts != 0u) {
      let r = 8u * countTrailingZeros(parts);
      parts &= parts - 1u;
      // Those that a part has no more of were never told, or are nothing.
      let faces = triangles + FACES * lump + 4u * r;
      let a = near_four(faces);
      let b = near_four(faces + 4u);
      let c = near_four(faces + 8u);
      let e = near_four(faces + 12u);
      let f = near_four(faces + 16u);
      let g = near_four(faces + 20u);
      let h = near_four(faces + 24u);
      let i = near_four(faces + 28u);
      best = nearer(best, a, o, d, least, lump, r);
      best = nearer(best, b, o, d, least, lump, r + 1u);
      best = nearer(best, c, o, d, least, lump, r + 2u);
      best = nearer(best, e, o, d, least, lump, r + 3u);
      best = nearer(best, f, o, d, least, lump, r + 4u);
      best = nearer(best, g, o, d, least, lump, r + 5u);
      best = nearer(best, h, o, d, least, lump, r + 6u);
      best = nearer(best, i, o, d, least, lump, r + 7u);
    }
  }
  return best;
}

// What a surface is across where it was met, on the side that the way came from.
fn across_at(it: Meeting, way: vec3<f32>) -> vec3<f32> {
  let size = near_triple(lump_at(it.lump) + 4u);
  let face = face_at(near_four(faces_at(it.lump) + 4u * it.triangle));
  let n = cross((face.b - face.a) * size, (face.c - face.a) * size);
  return normalize(select(-n, n, dot(n, way) < 0.0));
}
