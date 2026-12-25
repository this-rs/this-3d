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

// Everybody goes one way each, and many go side by side: they do the same thing at a time, or wait for one another. So a turn has a
// step to the next cell for those who are done with theirs, a cluster for those who have none, and eight triangles for those who have
// some that lie on their way.
//
// `least` is how far from the start something begins to count; what is met from behind counts from four times as far on, for a start may
// lie a little under what is told more coarsely.
fn meets(start: vec3<f32>, to: vec3<f32>, least: f32, most: f32) -> Meeting {
  let way = select(to, vec3<f32>(1e-7), abs(to) < vec3<f32>(1e-7));
  let over = 1.0 / way;
  let eye = near_triple(NEAR_EYE);
  let room = near_word(NEAR_ROOM);
  let notes = LUMPS + LUMP * room;
  let triangles = notes + NOTES * room;
  // Beyond the box that holds all there is nothing.
  let low = vec3<f32>(vec3<u32>(near_word(NEAR_LOW), near_word(NEAR_LOW + 1u), near_word(NEAR_LOW + 2u))) / 64.0 - FAR_UNDER;
  let high = vec3<f32>(vec3<u32>(near_word(NEAR_HIGH), near_word(NEAR_HIGH + 1u), near_word(NEAR_HIGH + 2u))) / 64.0 - FAR_UNDER;
  let ends = max((low - start) * over, (high - start) * over);
  var best = Meeting(min(most, min(ends.x, min(ends.y, ends.z)) + 0.01), NOBODY, 0u, true, 0u);
  // How far it has come, and in which level that is; what is left of the list of its cell; and of the cluster that it had from there the
  // parts that are left, where it is told, and the way as its own numbers have it.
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
      var c = vec3<i32>(0);
      var first = vec3<i32>(0);
      if (level > 0u) {
        let size = cell_size(level - 1u);
        first = first_cell(level - 1u, eye);
        c = vec3<i32>(floor(p / size)) - first;
        if (all(c >= vec3<i32>(0)) && all(c < vec3<i32>(CELLS))) {
          level--;
          if (level > 0u) {
            continue;
          }
        } else {
          first = first_cell(level, eye);
          c = vec3<i32>(floor(p / cell_size(level))) - first;
        }
      } else {
        first = first_cell(0u, eye);
        c = vec3<i32>(floor(p / CELL)) - first;
      }
      if (any(c < vec3<i32>(0)) || any(c >= vec3<i32>(CELLS))) {
        level++;
        if (level == NEAR_LEVELS) {
          break;
        }
        continue;
      }
      best.steps++;
      let size = cell_size(level);
      let block = block_at(level, c);
      let filled = vec2<u32>(near_word(block), near_word(block + 1u));
      var from_ = vec3<f32>(first + (c & vec3<i32>(-4))) * size;
      var wide = 4.0 * size;
      if ((filled.x | filled.y) != 0u) {
        from_ = vec3<f32>(first + c) * size;
        wide = size;
        let bit = bit_in_block(c);
        if ((select(filled.x, filled.y, bit > 31u) & (1u << (bit & 31u))) != 0u) {
          next = near_word(cell_at(level, c));
        }
      }
      let out = max((from_ - start) * over, (from_ + wide - start) * over);
      t = max(t, min(out.x, min(out.y, out.z))) + 5e-4 * size;
    }
    if (parts == 0u && next != 0u) {
      let note = notes + 2u * (next - 1u);
      next = near_word(note);
      let who = near_word(note + 1u);
      if (all(known != vec4<u32>(who))) {
        known = vec4<u32>(who, known.xyz);
        lump = who & 0xffffu;
        parts = who >> 16u;
        let at = LUMPS + LUMP * lump;
        let steps = 65535.0 / near_triple(at + 4u);
        o = (start - near_triple(at)) * steps;
        d = way * steps;
      }
    }
    var run = RUNS;
    if (parts != 0u) {
      let boxes = LUMPS + LUMP * lump + 16u;
      let inverse = 1.0 / d;
      while (parts != 0u && run == RUNS) {
        let r = countTrailingZeros(parts);
        parts &= parts - 1u;
        let box = vec3<u32>(near_word(boxes + 3u * r), near_word(boxes + 3u * r + 1u), near_word(boxes + 3u * r + 2u));
        let a = (vec3<f32>(box & vec3<u32>(0xffffu)) - 0.5 - o) * inverse;
        let b = (vec3<f32>(box >> vec3<u32>(16u)) + 0.5 - o) * inverse;
        let enter = max(min(a, b), vec3<f32>(least));
        let leave = min(max(a, b), vec3<f32>(best.far));
        if (max(enter.x, max(enter.y, enter.z)) <= min(leave.x, min(leave.y, leave.z))) {
          run = r;
        }
      }
    }
    if (run != RUNS) {
      let faces = triangles + FACES * lump + 40u * run;
      for (var k = 0u; k < min(8u, near_word(LUMPS + LUMP * lump + 3u) - 8u * run); k++) {
        let face = face_at(faces + 5u * k);
        let e1 = face.b - face.a;
        let e2 = face.c - face.a;
        let p = cross(d, e2);
        let det = dot(e1, p);
        let s = (o - face.a) / det;
        let u = dot(s, p);
        let q = cross(s, e1);
        let v = dot(d, q);
        let far = dot(e2, q);
        // Nothing is so of a way that lies in the plane of a triangle: it does not meet it.
        if (min(u, min(v, 1.0 - u - v)) >= -1e-6 && far < best.far && far > select(4.0 * least, least, det > 0.0)) {
          best = Meeting(far, lump, 8u * run + k, det > 0.0, best.steps);
        }
      }
    }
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
