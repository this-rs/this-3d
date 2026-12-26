// The lamps: where they are, which parts of the view each may light, and the pages of their shadows. Around a lamp the world is told
// on the six faces of a cube, each in nine levels: the finest has 32 pages across, the sixth is one page, and the last ones a part of
// one. Whoever uses this says by `lamp_word` how the buffer is read, and by `lamp_four` how four words are at once, that begin where a
// fourth does.

struct Lamp {
  at: vec3<f32>,
  // Beyond this there is nothing of it.
  reach: f32,
  light: vec3<f32>,
  decay: f32,
  // Which way it shines, with the cosine where its cone ends, or -2 for one that shines all around, and that where it is full.
  along: vec3<f32>,
  cone: f32,
  inner: f32,
  // Half as wide as what shines.
  size: f32,
  // 1: it casts a shadow. 2: it stands elsewhere than in the frame before.
  flags: u32,
  spare: u32,
}
const CASTS = 1u;
const MOVED = 2u;

// How many parts the view is cut in: across, up and down, and away from the eye.
const PARTS = vec3<u32>(16u, 9u, 24u);
const STEPS_OF_LAMP = 9u;
// Rows of pages of a face, all levels one after the other; of a lamp; and how many views of the world a lamp has.
const ROWS_OF_FACE = 66u;
const ROWS_OF_LAMP = 396u;
const VIEWS_OF_LAMP = 54u;
// What takes the numbers of a lamp's pages: a bit for each that is asked for, one for each that something moved in, one for each that
// is to be drawn; and of what moves one for each that something went over, that something of it is over, and that has one page more for it; how
// many are to be drawn of each level of each face, and of all of them, and how many have one more; which page of the atlas each is in, from one
// on; and a bit for each that is asked for in the next frame, by light on its way or for want of room.
const WANTED = 0u;
const STIRRED = 396u;
const FRESH = 792u;
const BUSY = 1188u;
const OVER = 1584u;
const PARTED = 1980u;
const MANY = 2376u;
const MANY_PARTED = 2436u;
const HELD = 2496u;
const ASKED = 15168u;
const BLOCK = 15564u;

fn lamp_room() -> u32 {
  return lamp_word(0u);
}
// Whether a program knows of lamps. What is never done takes its time all the same where a program has it: a frame that has no lamps is
// drawn by one that was made without them.
override LAMPS: bool = true;
fn lamp_count() -> u32 {
  if (!LAMPS) {
    return 0u;
  }
  return lamp_word(1u);
}
fn lamp_number(at: u32) -> f32 {
  return bitcast<f32>(lamp_word(at));
}
fn lamp_triple(at: u32) -> vec3<f32> {
  return vec3<f32>(lamp_number(at), lamp_number(at + 1u), lamp_number(at + 2u));
}
fn lamp_of(k: u32) -> Lamp {
  let at = 16u + 16u * k;
  let place = bitcast<vec4<f32>>(lamp_four(at));
  let light = bitcast<vec4<f32>>(lamp_four(at + 4u));
  let along = bitcast<vec4<f32>>(lamp_four(at + 8u));
  let more = lamp_four(at + 12u);
  return Lamp(place.xyz, place.w, light.xyz, light.w, along.xyz, along.w, bitcast<f32>(more.x), bitcast<f32>(more.y), more.z, 0u);
}
// Where the bits of a part of the view begin: one for each lamp that may light something in it.
fn part_at(part: u32) -> u32 {
  return 16u + 16u * lamp_room() + part * (lamp_room() / 32u);
}
fn block_of(k: u32) -> u32 {
  return 16u + lamp_room() * 124u + k * BLOCK;
}
// How much of each lamp gets to what a block of pixels shows, as far as the frames before found out: a byte for each lamp and block, all
// lamps of a block one after the other. How many pixels a block is wide, and how many there are across, is told by whoever draws.
// Whether each pixel looks for the shadow of each lamp in this frame, and not of one by chance (`shade.wgsl`): then none came before that knew
// of what it shows, or all is asked of it.
fn looks_for_all() -> bool {
  return (view.flags & (STEADY | KNOWN | BRIGHT | WHOLE)) != (STEADY | KNOWN);
}
fn side_of_block() -> u32 {
  return lamp_word(2u);
}
fn guesses_at(block: vec2<u32>) -> u32 {
  return 16u + lamp_room() * (124u + BLOCK) + (block.y * lamp_word(3u) + block.x) * (lamp_room() / 4u);
}
// Which lamps the pixels of a block heed (`heed.wgsl`), behind all that they know of them, on eight lines. First a bit for each distance that the block was looked at. On
// the next two the ways to take some of them, a word for each: which ones, four bits for each that is taken, and all ones for none. Then who they are, a word for
// each: the lamp in ten bits, how much of it gets there as far as is known in six, and by how much more it counts than it is, half as long as a number.
const MOST_BLOCKS = 8192u;
const HEEDED = 13u;
const TAKEN = 6u;
const WAYS_TO_TAKE = 8u;
fn heeded_at(block: vec2<u32>) -> u32 {
  return 16u + lamp_room() * (124u + BLOCK + MOST_BLOCKS / 4u) + (block.y * lamp_word(3u) + block.x) * 32u;
}
// A lamp that a pixel looked for, and how much of it gets there, in thirtieths, as a number that sixteen bits tell exactly.
fn told_as(which: u32, got: f32) -> f32 {
  return bitcast<f32>(((u32(got * 29.0 + 0.5) + 113u) << 23u) | (which << 13u));
}
// The word of a page's bit, counted from the first of its lamp.
fn lamp_row(face: u32, level: u32, y: u32) -> u32 {
  return face * ROWS_OF_FACE + select(64u - (64u >> level), 57u + level, level > 5u) + y;
}
// How many pages a level has across a face, and how many texels.
fn pages_of_lamp(level: u32) -> u32 {
  return max(32u >> level, 1u);
}
fn texels_of_lamp(level: u32) -> f32 {
  return f32((32u * OWN) >> level);
}

// Which part of the view a place is in: a sixteenth of its width, a ninth of its height, and as far away as so many thirds more.
fn slice_of(far: f32) -> u32 {
  return u32(clamp(log2(max(far, 0.25) * 4.0) * 2.0, 0.0, f32(PARTS.z) - 1.0));
}
fn far_of(slice: u32) -> f32 {
  return select(0.25 * exp2(f32(slice) * 0.5), 0.0, slice == 0u);
}
fn part_of(pixel: vec2<f32>, deep: f32) -> u32 {
  let at = vec2<u32>(clamp(pixel / vec2<f32>(view.size) * vec2<f32>(PARTS.xy), vec2<f32>(0.0), vec2<f32>(PARTS.xy) - 1.0));
  return (slice_of(view.near / deep) * PARTS.y + at.y) * PARTS.x + at.x;
}

// What a lamp sends to a place that faces it, `to` being the way from there to the lamp and `far` how long it is.
fn sent(lamp: Lamp, to: vec3<f32>, far: f32) -> f32 {
  if (far >= lamp.reach || far <= 0.0) {
    return 0.0;
  }
  let along = -dot(to, lamp.along) / far;
  if (along <= lamp.cone) {
    return 0.0;
  }
  var share = 1.0;
  if (lamp.inner > lamp.cone) {
    let x = min((along - lamp.cone) / (lamp.inner - lamp.cone), 1.0);
    share = x * x * (3.0 - 2.0 * x);
  }
  let near = far / lamp.reach;
  let end = 1.0 - near * near * near * near;
  return share * end * end / max(pow(far, lamp.decay), 0.01);
}

// The face of the cube that a way from a lamp goes through, and the way in the axes of that face: `z` is how far, straight out. They
// turn so that a triangle that shows its face to the lamp goes around as it does on a screen.
fn face_of(way: vec3<f32>) -> u32 {
  let far = abs(way);
  if (far.x >= far.y && far.x >= far.z) {
    return select(1u, 0u, way.x > 0.0);
  }
  if (far.y >= far.z) {
    return select(3u, 2u, way.y > 0.0);
  }
  return select(5u, 4u, way.z > 0.0);
}
fn on_face(face: u32, way: vec3<f32>) -> vec3<f32> {
  switch face {
    case 0u: { return vec3<f32>(way.z, way.y, way.x); }
    case 1u: { return vec3<f32>(way.y, way.z, -way.x); }
    case 2u: { return vec3<f32>(way.x, way.z, way.y); }
    case 3u: { return vec3<f32>(way.z, way.x, -way.y); }
    case 4u: { return vec3<f32>(way.y, way.x, way.z); }
    default: { return vec3<f32>(way.x, way.y, -way.z); }
  }
}
// The level whose texels are no larger, so far from the lamp, than a pixel is there, or so many times twice as large.
fn level_of_lamp(far: f32, pixel: f32, coarser: f32) -> u32 {
  let finest = 2.0 * far / texels_of_lamp(0u);
  return u32(clamp(floor(log2(pixel / finest) + coarser), 0.0, f32(STEPS_OF_LAMP) - 1.0));
}
// The level, between two of them, where what may stand between a place and a part of what shines is four texels wide, as long as it is
// no nearer to the lamp than a third of the way.
fn search_of_lamp(lamp: Lamp, far: f32, first: u32) -> f32 {
  return clamp(log2(texels_of_lamp(0u) * lamp.size / (2.0 * far)), f32(first), f32(STEPS_OF_LAMP) - 1.0);
}
// How large a pixel is where something is so deep.
fn pixel_at(deep: f32) -> f32 {
  let tall = length(vec3<f32>(view.clip[0].y, view.clip[1].y, view.clip[2].y));
  return 2.0 * view.near / (deep * tall * f32(view.size.y));
}

// Which pages of a level of a face a box casts its shadow on, from the first to the last: `z` and `w` are less than `x` and `y` if
// none.
fn reach_of_lamp(lamp: Lamp, face: u32, level: u32, rows: mat3x4<f32>, center: vec3<f32>, half: vec3<f32>) -> vec4<i32> {
  let none = vec4<i32>(1, 1, 0, 0);
  let to = put(rows, center) - lamp.at;
  let a = turned(rows, vec3<f32>(half.x, 0.0, 0.0));
  let b = turned(rows, vec3<f32>(0.0, half.y, 0.0));
  let c = turned(rows, vec3<f32>(0.0, 0.0, half.z));
  if (dot(to, to) > pow(lamp.reach + length(abs(a) + abs(b) + abs(c)), 2.0)) {
    return none;
  }
  let middle = on_face(face, to);
  let x = on_face(face, a);
  let y = on_face(face, b);
  let z = on_face(face, c);
  let across = texels_of_lamp(level) / f32(OWN);
  let most = f32(pages_of_lamp(level)) - 1.0;
  let rim = f32(RIM) / f32(OWN);
  let wide = 1.0 + 2.0 * rim / across;
  var low = vec2<f32>(1e30);
  var high = vec2<f32>(-1e30);
  var beyond = vec4<u32>(0u);
  var close = 0u;
  for (var k = 0u; k < 8u; k++) {
    let p = middle + select(-x, x, (k & 1u) != 0u) + select(-y, y, (k & 2u) != 0u) + select(-z, z, (k & 4u) != 0u);
    let side = p.z * wide;
    beyond += vec4<u32>(vec4<f32>(-side, -side, p.x, p.y) > vec4<f32>(p.x, p.y, side, side));
    if (p.z < TOO_NEAR) {
      close++;
    } else {
      low = min(low, p.xy / p.z);
      high = max(high, p.xy / p.z);
    }
  }
  if (any(beyond == vec4<u32>(8u)) || close == 8u) {
    return none;
  }
  if (close > 0u) {
    low = vec2<f32>(-1.0);
    high = vec2<f32>(1.0);
  }
  let first = vec2<i32>(floor(clamp((low * 0.5 + 0.5) * across - rim, vec2<f32>(0.0), vec2<f32>(across))));
  let last = vec2<i32>(floor(clamp((high * 0.5 + 0.5) * across + rim, vec2<f32>(-1.0), vec2<f32>(most))));
  return vec4<i32>(first, last);
}
