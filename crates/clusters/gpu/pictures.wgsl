// What lies on a surface: pictures of any size, told by pages (`crates/clusters/src/pictures.rs`). A pixel looks at the level that is as
// fine there as the pixel is; and as long as the page that it wants is not there, at the next coarser one that is. One page of each picture,
// with all its small levels, is there before anything else.

const LEAF = 128.0;
const LEAF_RIM = 8.0;
const LEAF_WIDE = 144.0;
const LAYER_WIDE = 1024.0;
// Where a page hangs, as `leaves` has it in a word, that is 0 as long as it hangs nowhere: on which layer, in which row and column.
struct Square {
  corner: vec2<f32>,
  layer: u32,
}
fn square_of(held: u32) -> Square {
  return Square(vec2<f32>(vec2<u32>((held & 15u) - 1u, (held >> 4u) & 15u)) * LEAF_WIDE, held >> 8u);
}
// A place of the page there. Between two texels there are 256 steps for whoever mixes them, and it is put on one of these: so what is seen of a
// page is the same to the last bit wherever it hangs.
fn on_sheet(square: Square, at: vec2<f32>) -> vec2<f32> {
  return (square.corner + round(at * 256.0) / 256.0) / LAYER_WIDE;
}
// The first of the levels that share a page is so many texels wide, as a power of two; and where each of them begins there.
const SMALL_LEVEL = 6u;
fn nook_of(k: u32) -> vec2<f32> {
  switch k {
    case 0u: { return vec2<f32>(0.0, 0.0); }
    case 1u: { return vec2<f32>(80.0, 0.0); }
    case 2u: { return vec2<f32>(80.0, 48.0); }
    case 3u: { return vec2<f32>(112.0, 48.0); }
    case 4u: { return vec2<f32>(112.0, 72.0); }
    case 5u: { return vec2<f32>(80.0, 80.0); }
    default: { return vec2<f32>(98.0, 92.0); }
  }
}
// By how much longer than wide the patch of a picture may be that a pixel shows: one that is longer is looked at more coarsely.
const MOST_ALONG = 6.0;

// Where on a surface a pixel is, as its pictures have it, and how far that goes from one pixel to the next, across and down.
struct Laid {
  at: vec2<f32>,
  right: vec2<f32>,
  down: vec2<f32>,
}
// What a matter says of its picture: the sides as powers of two, what is beyond them, and whether there is one at all.
struct Sides {
  bits: vec2<u32>,
  size: vec2<f32>,
  beyond: vec2<u32>,
}
fn sides_of(told: u32) -> Sides {
  let bits = vec2<u32>(told, told >> 4u) & vec2<u32>(15u);
  return Sides(bits, vec2<f32>(vec2<u32>(1u) << bits), vec2<u32>(told >> 8u, told >> 10u) & vec2<u32>(3u));
}
// Whether a matter has a picture; and whether a program has to do with it.
fn wears(told: u32) -> bool {
  return (told >> 16u) != 0u;
}
fn is_dressed(told: u32) -> bool {
  return PICTURES && wears(told);
}
// How many levels have pages of their own.
fn large_levels(sides: Sides) -> u32 {
  let most = max(sides.bits.x, sides.bits.y);
  return most - min(most, SMALL_LEVEL);
}
// A place within the picture, whatever is beyond its sides; and which way it goes there from left to right and from top to bottom.
struct Inside {
  at: vec2<f32>,
  way: vec2<f32>,
}
fn inside(at: vec2<f32>, beyond: vec2<u32>) -> Inside {
  let again = at - floor(at);
  let half = 0.5 * at - floor(0.5 * at);
  let mirrored = 1.0 - abs(2.0 * half - 1.0);
  let is_mirrored = beyond == vec2<u32>(1u);
  let is_last = beyond == vec2<u32>(2u);
  return Inside(select(select(again, mirrored, is_mirrored), clamp(at, vec2<f32>(0.0), vec2<f32>(1.0)), is_last), select(vec2<f32>(1.0), vec2<f32>(-1.0), is_mirrored & (half > vec2<f32>(0.5))));
}
// Which level a pixel looks at, of all that there are: that on which so much of the patch that it shows as `limits.y` says is one or two texels
// wide where it is narrowest.
fn level_wanted(sides: Sides, right: vec2<f32>, down: vec2<f32>) -> u32 {
  let a = view.limits.y * right * sides.size;
  let b = view.limits.y * down * sides.size;
  let long = sqrt(max(dot(a, a), dot(b, b)));
  let narrow = abs(a.x * b.y - a.y * b.x) / max(long, 1e-12);
  let least = max(narrow, long / MOST_ALONG);
  return u32(clamp(floor(log2(max(least, 1.0))), 0.0, f32(max(sides.bits.x, sides.bits.y))));
}
// Which page a place is on, counted from the first of its picture; `level` is one that has pages of its own.
fn leaf_of(sides: Sides, level: u32, at: vec2<u32>) -> u32 {
  var before = 0u;
  for (var k = 0u; k < level; k++) {
    let left = max(vec2<i32>(sides.bits) - i32(k) - 7, vec2<i32>(0));
    before += 1u << u32(left.x + left.y);
  }
  let left = max(vec2<i32>(sides.bits) - i32(level) - 7, vec2<i32>(0));
  return before + (at.y << u32(left.x)) + at.x;
}
// Where a place is on a level, in its texels; which page that is on, and where that begins.
struct Spot_ {
  leaf: u32,
  // On the page, from its corner, with its rim.
  at: vec2<f32>,
}
fn spot_on(sides: Sides, level: u32, at: vec2<f32>) -> Spot_ {
  let size = max(sides.size * exp2(-f32(level)), vec2<f32>(1.0));
  let texel = at * size;
  let large = large_levels(sides);
  if (level >= large) {
    let most = max(sides.bits.x, sides.bits.y);
    return Spot_(leaf_of(sides, large, vec2<u32>(0u)), nook_of(SMALL_LEVEL - (most - level)) + LEAF_RIM + texel);
  }
  let page = min(floor(texel / LEAF), max(ceil(size / LEAF) - 1.0, vec2<f32>(0.0)));
  return Spot_(leaf_of(sides, level, vec2<u32>(page)), texel - page * LEAF + LEAF_RIM);
}

// Where a corner of a cluster is in the pictures of its surface.
fn corner_laid(it: Drawn, mesh: Mesh, v: u32) -> vec2<f32> {
  let at = mesh.clusters + 16u * it.cluster;
  let first = mesh.geometry + words[at + 7u];
  let low = vec2<i32>(bitcast<i32>(words[first]), bitcast<i32>(words[first + 1u]));
  let look = looks_of(it) + 2u * v;
  let own = vec2<u32>((words[look] >> 22u) | ((words[look + 1u] & 127u) << 10u), (words[look + 1u] >> 7u) & 0x1ffffu);
  return vec2<f32>(low + vec2<i32>(own)) * (mesh.uv_step * f32(1u << ((words[at + 14u] >> 21u) & 15u)));
}
// How far the pixels are on the screen that one is compared with, across and up: they go two by two, from the bottom left; that is how a
// graphics processor compares them, and the tracer with it.
fn beside_pixel(pixel: vec2<u32>) -> vec2<f32> {
  let step = 2.0 / vec2<f32>(view.size);
  return select(-step, step, (vec2<u32>(pixel.x, view.size.y - 1u - pixel.y) & vec2<u32>(1u)) == vec2<u32>(0u));
}
// Where a pixel is in them, from the share that each corner has in it and in the pixels beside it. Where fewer pixels are drawn than the
// screen has, a pixel is one of the screen.
fn laid_at(corners: mat3x2<f32>, here: vec3<f32>, right: vec3<f32>, down: vec3<f32>) -> Laid {
  let finer = vec2<f32>(view.size) / vec2<f32>(view.outer);
  return Laid(corners * here, corners * (right - here) * finer.x, corners * (down - here) * finer.y);
}
