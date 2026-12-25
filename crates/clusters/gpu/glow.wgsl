// The light that goes on from what it falls on. It changes slowly from one place to the next: one way is gone for each tile of some
// pixels, and a frame goes on from those before it. Whoever uses this says by `glow_word` how the buffer is read.

// How many tiles there is room for, and how many words are told of each: where light is looked for in this frame; what is known of it,
// twice, for this frame and the one before; and what comes of that, twice, for whoever makes it smoother.
const TILES = 65536u;
const SPOT = 12u;
const PAST = 8u;
const SOFT = 8u;
const PAST_AT = 786432u;
const SOFT_AT = 1835008u;
// And of each block of eight by eight tiles, by how much what comes along a way is another than a frame ago, and how much that is.
const STIR_AT = 2883584u;
const BLOCKS_ROOM = 2048u;
// And, in a word, how much has changed of late in all that is seen: 1 is all of it.
const UNREST_AT = 2885632u;
// And of each block a place that light may go on from in the next frame, and what it is across there, or nothing.
const WALK_AT = 2885636u;
const WALK = 4u;
// And of each tile that had its turn what became of its way, for the frame after: where it began, which way it went, and from how far
// on something counted; how bright the place is that it met, and whether anything is known of what lights that; what came along it; and
// that place itself, what it is across there, and what of the light that falls there it sends on.
const KEPT_AT = 2893828u;
const KEPT = 16u;
// And of each block the places that light went on to in this frame.
const STOPS_AT = 3942404u;
const STOP = 12u;

fn glow_number(at: u32) -> f32 {
  return bitcast<f32>(glow_word(at));
}
fn glow_triple(at: u32) -> vec3<f32> {
  return vec3<f32>(glow_number(at), glow_number(at + 1u), glow_number(at + 2u));
}
fn tile_at(t: vec2<i32>) -> u32 {
  return u32(t.y) * view.tiles.x + u32(t.x);
}
// The pixel of a tile where light is looked for in this frame: another one each time, by a step that is no part of any small number, so
// that they all have their turn.
fn pixel_of(t: vec2<u32>) -> vec2<u32> {
  let turn = (view.count * 7u + t.x * 5u + t.y * 11u) % (view.tile * view.tile);
  return min(t * view.tile + vec2<u32>(turn % view.tile, turn / view.tile), view.size - 1u);
}
fn spot_of(tile: u32) -> u32 {
  return SPOT * tile;
}
// Of this frame, or, with 1, of the one before.
fn past_of(tile: u32, before: u32) -> u32 {
  return PAST_AT + PAST * (TILES * ((view.count + before) & 1u) + tile);
}
// Of the tiles every other one has its turn, like the fields of a chessboard: the `k`-th of a row, in a frame.
fn turn_of(k: vec2<u32>, count: u32) -> vec2<u32> {
  return vec2<u32>(2u * k.x + ((k.y + count) & 1u), k.y);
}
fn kept_of(tile: u32) -> u32 {
  return KEPT_AT + KEPT * tile;
}
fn soft_of(tile: u32, which: u32) -> u32 {
  return SOFT_AT + SOFT * (TILES * which + tile);
}

// A way in one word, on an unfolded diamond; and three numbers in one and a half.
fn folded(n: vec3<f32>) -> u32 {
  let p = n.xy / (abs(n.x) + abs(n.y) + abs(n.z));
  let q = select(p, (1.0 - abs(p.yx)) * select(vec2<f32>(-1.0), vec2<f32>(1.0), p >= vec2<f32>(0.0)), n.z < 0.0);
  return pack2x16snorm(q);
}
fn opened_out(told: u32) -> vec3<f32> {
  let p = unpack2x16snorm(told);
  let z = 1.0 - abs(p.x) - abs(p.y);
  let over = max(-z, 0.0);
  return normalize(vec3<f32>(p + select(vec2<f32>(over), vec2<f32>(-over), p >= vec2<f32>(0.0)), z));
}

// What is known of the light at a place: where that is and what it is across there; how much falls on it from all around, and from
// which side more than from the others, as bright as that is; and from how many ways it is known, or none, or less than none where there
// is nobody.
struct Glow {
  place: vec3<f32>,
  normal: vec3<f32>,
  light: vec3<f32>,
  lean: vec3<f32>,
  many: f32,
}
fn glow_at(at: u32) -> Glow {
  let a = unpack2x16float(glow_word(at + 4u));
  let b = unpack2x16float(glow_word(at + 5u));
  let c = unpack2x16float(glow_word(at + 6u));
  return Glow(glow_triple(at), opened_out(glow_word(at + 3u)), vec3<f32>(a, b.x), vec3<f32>(b.y, c), glow_number(at + 7u));
}
fn brightness(c: vec3<f32>) -> f32 {
  return dot(c, vec3<f32>(0.2126, 0.7152, 0.0722));
}
// What of it falls on something else that is there and looks elsewhere. A half of what one gains by leaning over comes from the ground
// that is seen instead of the sky.
fn falling(it: Glow, normal: vec3<f32>) -> vec3<f32> {
  let same = dot(normal, it.normal);
  let aside = dot(it.lean, normal) - dot(it.lean, it.normal) * same;
  return it.light * max(0.75 + 0.25 * same + 8.0 / 3.0 * aside / max(brightness(it.light), 1e-6), 0.0);
}
// How large a pixel is at a place, in metres for each metre that it is away.
fn pixel_wide() -> f32 {
  let tall = length(vec3<f32>(view.clip[0].y, view.clip[1].y, view.clip[2].y));
  return 2.0 / (tall * f32(view.size.y));
}
