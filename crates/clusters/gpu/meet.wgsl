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

// Everybody goes a way, and many go side by side: they do the same thing at a time, or wait for one another. So what there is to do is told
// in four pieces, each of which reads all that it needs at once, for to wait for what is read takes longer than all else: a step to the
// next cell; a look at who is noted there; a closer one at a cluster; and eight of its triangles.
//
// `least` is how far from the start something begins to count; what is met from behind counts from four times as far on, for a start may
// lie a little under what is told more coarsely.
struct Going {
  start: vec3<f32>,
  least: f32,
  way: vec3<f32>,
  // How far it has come, and in which level of cells that is.
  t: f32,
  level: u32,
  // What is left of the list of its cell, and which pieces of that the way goes through.
  next: u32,
  pieces: vec2<u32>,
  // The cluster that it had from there: those of its parts that are to be looked at, or to be met; which it is; and the way as the steps of
  // its triangles have it.
  closer: u32,
  parts: u32,
  lump: u32,
  o: vec3<f32>,
  d: vec3<f32>,
  // The last ones that were looked at: a cluster is in several cells, one after the other.
  known: vec4<u32>,
  // How many cells it went through and how many clusters of these it had to look at: as many whoever comes first in a list.
  spent: u32,
  done: bool,
}
var<private> going: Going;
var<private> best: Meeting;
// Where the lists begin, where the triangles do, and where the eye was.
var<private> notes_from: u32;
var<private> faces_from: u32;
var<private> told_from: vec3<f32>;

fn find_world() {
  let room = near_word(NEAR_ROOM);
  notes_from = LUMPS + LUMP * room;
  faces_from = notes_from + NOTES * room;
  told_from = bitcast<vec3<f32>>(near_four(NEAR_EYE).xyz);
}
fn set_out(start: vec3<f32>, to: vec3<f32>, least: f32, most: f32, t: f32) {
  let way = select(to, vec3<f32>(1e-7), abs(to) < vec3<f32>(1e-7));
  // Beyond the box that holds all there is nothing.
  let low = vec3<f32>(near_four(NEAR_LOW).xyz) / 64.0 - FAR_UNDER;
  let high = vec3<f32>(near_four(NEAR_HIGH).xyz) / 64.0 - FAR_UNDER;
  let ends = max((low - start) / way, (high - start) / way);
  best = Meeting(min(most, min(ends.x, min(ends.y, ends.z)) + 0.01), NOBODY, 0u, true, 0u);
  going = Going(start, least, way, t, 0u, 0u, vec2<u32>(0u), 0u, 0u, 0u, vec3<f32>(0.0), vec3<f32>(1.0), vec4<u32>(NOBODY), 0u, false);
}
// Whether it is through with its cell, and has another one before it.
fn may_step() -> bool {
  return !going.done && (going.next | going.closer | going.parts) == 0u;
}
fn step_on() {
  going.spent++;
  // What was met further on than the last cell may have something before it.
  if (going.t >= best.far) {
    going.done = true;
    return;
  }
  let over = 1.0 / going.way;
  let p = going.start + going.way * going.t;
  // The finest level that has the place: from one step to the next it is mostly the same.
  let finer = max(going.level, 1u) - 1u;
  let c_ = vec3<i32>(floor(p / cell_size(finer))) - first_cell(finer, told_from);
  if (going.level > 0u && all(c_ >= vec3<i32>(0)) && all(c_ < vec3<i32>(CELLS))) {
    going.level--;
    return;
  }
  let size = cell_size(going.level);
  let first = first_cell(going.level, told_from);
  let c = vec3<i32>(floor(p / size)) - first;
  if (any(c < vec3<i32>(0)) || any(c >= vec3<i32>(CELLS))) {
    going.level++;
    going.done = going.level == NEAR_LEVELS;
    return;
  }
  best.steps++;
  let block = near_four(block_at(going.level, c));
  let head = near_word(cell_at(going.level, c));
  let filled = select(block.xy, block.zw, (block_at(going.level, c) & 2u) != 0u);
  let alone = (filled.x | filled.y) != 0u;
  let from_ = vec3<f32>(first + select(c & vec3<i32>(-4), c, alone)) * size;
  let wide = select(4.0 * size, size, alone);
  let out = max((from_ - going.start) * over, (from_ + wide - going.start) * over);
  let until = min(out.x, min(out.y, out.z));
  if (head != 0u) {
    // Which of the four by four by four pieces of the cell it goes through, one after the other. A triangle is noted a hair beyond
    // where it is, so that none is missed where one ends and the next one begins.
    let fine = 0.25 * size;
    let begin = going.start + going.way * max(going.t, going.least);
    var at = clamp(vec3<i32>(floor((begin - from_) / fine)), vec3<i32>(0), vec3<i32>(3));
    let ahead = select(vec3<i32>(-1), vec3<i32>(1), going.way > vec3<f32>(0.0));
    var border = (from_ + vec3<f32>(at + max(ahead, vec3<i32>(0))) * fine - going.start) * over;
    let apart = fine * abs(over);
    var pieces = vec2<u32>(0u);
    for (var k = 0u; k < 10u; k++) {
      let bit = 1u << u32(((at.z & 1) * 4 + at.y) * 4 + at.x);
      pieces |= select(vec2<u32>(bit, 0u), vec2<u32>(0u, bit), at.z >= 2);
      let nearest = min(border.x, min(border.y, border.z));
      let along = select(select(vec3<i32>(0, 0, 1), vec3<i32>(0, 1, 0), border.y <= border.z), vec3<i32>(1, 0, 0), border.x <= min(border.y, border.z));
      at += along * ahead;
      border += vec3<f32>(along) * apart;
      if (nearest >= until || any(at < vec3<i32>(0)) || any(at > vec3<i32>(3))) {
        break;
      }
    }
    going.next = head;
    going.pieces = pieces;
  }
  going.t = max(going.t, until) + 5e-4 * size;
}
fn may_look() -> bool {
  return going.next != 0u && (going.closer | going.parts) == 0u;
}
fn look_up() {
  let note = near_four(notes_from + NOTE * (going.next - 1u));
  going.next = note.x;
  if (((note.z & going.pieces.x) | (note.w & going.pieces.y)) == 0u) {
    return;
  }
  going.spent++;
  if (all(going.known != vec4<u32>(note.y))) {
    going.known = vec4<u32>(note.y, going.known.xyz);
    going.lump = note.y & 0xffffu;
    going.closer = note.y >> 16u;
  }
}
fn look_closer() {
  let own = LUMPS + LUMP * going.lump;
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
  let o = (going.start - bitcast<vec3<f32>>(corner.xyz)) / bitcast<vec3<f32>>(size.xyz);
  let d = going.way / bitcast<vec3<f32>>(size.xyz);
  let back = 1.0 / d;
  going.parts = going.closer & (boxes_met(a, a_, o, back, going.least, best.far) | (boxes_met(b, b_, o, back, going.least, best.far) << 4u)
    | (boxes_met(c, c_, o, back, going.least, best.far) << 8u) | (boxes_met(e, e_, o, back, going.least, best.far) << 12u));
  going.closer = 0u;
  going.o = o * FINE_STEPS;
  going.d = d * FINE_STEPS;
}
fn try_eight() {
  let r = 8u * countTrailingZeros(going.parts);
  going.parts &= going.parts - 1u;
  // Where a part has less than eight, the others are nothing.
  let faces = faces_from + FACES * going.lump + 4u * r;
  let a = near_four(faces);
  let b = near_four(faces + 4u);
  let c = near_four(faces + 8u);
  let e = near_four(faces + 12u);
  let f = near_four(faces + 16u);
  let g = near_four(faces + 20u);
  let h = near_four(faces + 24u);
  let i = near_four(faces + 28u);
  best = nearer(best, a, going.o, going.d, going.least, going.lump, r);
  best = nearer(best, b, going.o, going.d, going.least, going.lump, r + 1u);
  best = nearer(best, c, going.o, going.d, going.least, going.lump, r + 2u);
  best = nearer(best, e, going.o, going.d, going.least, going.lump, r + 3u);
  best = nearer(best, f, going.o, going.d, going.least, going.lump, r + 4u);
  best = nearer(best, g, going.o, going.d, going.least, going.lump, r + 5u);
  best = nearer(best, h, going.o, going.d, going.least, going.lump, r + 6u);
  best = nearer(best, i, going.o, going.d, going.least, going.lump, r + 7u);
}
// About as much of each as a way needs of it: whoever has no use for one waits for the others. `most` is how much it may spend.
fn go_on_together(most: u32) {
  for (var k = 0u; k < 6u && may_step() && going.spent < most; k++) {
    step_on();
  }
  for (var k = 0u; k < 8u && may_look(); k++) {
    look_up();
  }
  if (going.closer != 0u) {
    look_closer();
  }
  for (var k = 0u; k < 2u && going.parts != 0u; k++) {
    try_eight();
  }
}
// All of a way.
fn meets(start: vec3<f32>, to: vec3<f32>, least: f32, most: f32) -> Meeting {
  find_world();
  set_out(start, to, least, most, 0.0);
  for (var k = 0u; k < 4096u && !going.done; k++) {
    go_on_together(0xffffffffu);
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

// How far something may be off where light meets it, in metres: as the clusters are, by so many pixels of when they were told.
fn foot_at(p: vec3<f32>) -> f32 {
  let from_ = bitcast<vec4<f32>>(near_four(NEAR_EYE));
  return max(distance(p, from_.xyz) / from_.w * near_number(NEAR_OFF), 1e-3);
}
