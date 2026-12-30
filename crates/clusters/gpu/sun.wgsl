// The shadow of the sun, by pages. Seen from the sun, the world is told in levels, each twice as coarse as the one before and around
// the eye; a level is cut into pages, and of those only the ones that a pixel looks at are there. They stay as long as nothing in
// them moves: a frame draws what comes into sight.

// Of the texels along a page these are its own; so many of its neighbours' are told on each side of them, for a pixel looks at more
// than one.
const OWN = 120u;
const RIM = 4u;
const WIDE = 128u;
// The pages lie in a sheet, so many side by side.
const SHEET = 32u;
fn sheet_at(page: u32) -> vec2<u32> {
  return vec2<u32>(page % SHEET, page / SHEET) * WIDE;
}
// How many pages a level has along each side, how many levels there are, and how large a texel of the first is.
const ACROSS = 64u;
const LEVELS = 12u;
const FINEST = 0.00048828125;
// How many levels coarser the shadow is looked at, where its edge is soft.
const SOFTER = 3u;
// Nearer than this to a lamp nothing casts a shadow, in metres.
const TOO_NEAR = 0.01;
// Words of a bit for each page of a level.
const BITS = 128u;

// Who a page is told for: its level, from one on, for nobody has none; which page of that, counted from the middle of the world;
// and for how many frames nobody has looked at it.
struct Owner {
  level: u32,
  x: i32,
  y: i32,
  age: u32,
}

struct Sun {
  right: vec3<f32>,
  up: vec3<f32>,
  toward: vec3<f32>,
}
fn the_sun() -> Sun {
  let toward = normalize(view.sun.xyz);
  let side = select(vec3<f32>(0.0, 1.0, 0.0), vec3<f32>(1.0, 0.0, 0.0), abs(toward.y) > 0.9);
  let right = normalize(cross(side, toward));
  return Sun(right, cross(toward, right), toward);
}
// Across the light, and how high towards the sun.
fn from_sun(sun: Sun, p: vec3<f32>) -> vec3<f32> {
  return vec3<f32>(dot(sun.right, p), dot(sun.up, p), dot(sun.toward, p));
}
// Whole photographs use exact cooked solar casters, never positive-error LOD.
fn exact_sun() -> bool {
  return (view.flags & WHOLE) != 0u && view.tone == 6u && any(view.sunlight.rgb > vec3<f32>(0.0));
}
// Cache identity includes caster policy. This key is not a physical radius.
fn sun_shadow_key() -> vec4<f32> {
  return vec4<f32>(view.sun.xyz, select(view.sun.w, -1.0 - abs(view.sun.w), exact_sun()));
}
fn texel_of(level: u32) -> f32 {
  return FINEST * f32(1u << level);
}
// The first page of what a level covers.
fn corner_page(sun: Sun, level: u32) -> vec2<i32> {
  let eye = from_sun(sun, view.eye).xy;
  return vec2<i32>(floor(eye / (f32(OWN) * texel_of(level)))) - i32(ACROSS / 2u);
}
// The word and the bit of a page, and its place in the table, where it is in its level.
fn word_of(level: u32, page: vec2<u32>) -> u32 {
  return level * BITS + page.y * 2u + (page.x >> 5u);
}
fn bit_of(page: vec2<u32>) -> u32 {
  return 1u << (page.x & 31u);
}
fn entry_of(level: u32, page: vec2<u32>) -> u32 {
  return (level * ACROSS + page.y) * ACROSS + page.x;
}

// Which pages of a level a box is in the light of, from the first to the last: `z` and `w` are less than `x` and `y` if none.
fn reach(sun: Sun, level: u32, rows: mat3x4<f32>, center: vec3<f32>, half: vec3<f32>) -> vec4<i32> {
  let middle = from_sun(sun, put(rows, center)).xy;
  let x = from_sun(sun, turned(rows, vec3<f32>(half.x, 0.0, 0.0))).xy;
  let y = from_sun(sun, turned(rows, vec3<f32>(0.0, half.y, 0.0))).xy;
  let z = from_sun(sun, turned(rows, vec3<f32>(0.0, 0.0, half.z))).xy;
  let wide = abs(x) + abs(y) + abs(z) + texel_of(level) * f32(RIM);
  return pages_within(sun, level, middle - wide, middle + wide);
}
// The same for what is told straight across the light, from its lowest corner to its highest.
fn pages_within(sun: Sun, level: u32, least: vec2<f32>, most: vec2<f32>) -> vec4<i32> {
  let size = f32(OWN) * texel_of(level);
  let corner = corner_page(sun, level);
  let low = vec2<i32>(floor(least / size)) - corner;
  let high = vec2<i32>(floor(most / size)) - corner;
  return vec4<i32>(max(low, vec2<i32>(0)), min(high, vec2<i32>(i32(ACROSS) - 1)));
}
// Of a word of a row, the bits from the first page to the last.
fn within(span: vec4<i32>, word: i32) -> u32 {
  let low = max(span.x - 32 * word, 0);
  let high = min(span.z - 32 * word, 31);
  if (low > high) {
    return 0u;
  }
  return (0xffffffffu << u32(low)) & (0xffffffffu >> u32(31 - high));
}

// Where a pixel is in the world, from how deep it is.
fn spot_at(pixel: vec2<f32>, depth: f32) -> vec3<f32> {
  return view.eye + way_of(pixel) * (view.near / depth);
}
// The level whose texels are no larger than a pixel is there, or so many times twice as large.
fn level_at(depth: f32, coarser: f32) -> u32 {
  let tall = length(vec3<f32>(view.clip[0].y, view.clip[1].y, view.clip[2].y));
  let pixel = 2.0 * view.near / (depth * tall * f32(view.size.y));
  return u32(clamp(floor(log2(pixel / FINEST) + coarser), 0.0, f32(LEVELS) - 1.0));
}

// How high something is towards the sun, in steps of 2⁻¹⁷ m: whole numbers, of which the highest wins.
fn height_of(h: f32) -> u32 {
  return bitcast<u32>(i32(clamp(h, -16000.0, 16000.0) * 131072.0)) ^ 0x80000000u;
}
fn high_of(told: u32) -> f32 {
  return f32(bitcast<i32>(told ^ 0x80000000u)) / 131072.0;
}
