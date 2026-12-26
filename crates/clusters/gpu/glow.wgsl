// The light that goes on from what it falls on. It changes slowly from one place to the next: one way is gone for each tile of some
// pixels, and a frame goes on from those before it. Whoever uses this says by `glow_word` how the buffer is read, and by `glow_four` how
// four words are at once, that begin where a fourth does: all that belongs together does so, for each four of them are written by one.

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
// And of each tile that had its turn what became of its way, for the frame after: where it began, and which way it went; from how far on
// something counted, how bright the place is that it met, whether anything is known of what lights that, and how far the way had come,
// if it was not done; that place itself, and what it is across there; and what came along the way, and what of the light that falls there
// it sends on.
const KEPT_AT = 2885636u;
const KEPT = 16u;
// And of each block of eight by four tiles some walkers, that go on from frame to frame: where one is, and what it is across there, or
// nothing; how many stretches it has come, whether it mends the tile that it set out from, and which one that is; how far it has come on the
// way that it goes, if it is not done with it; which way that is; and by how much it counts.
const WALK_AT = 3934212u;
const WALK = 8u;
const WALKERS = 8u;
const MENDS = 128u;
// And the last places that each went on from: where that is, what it is across there; what has come back to it from further on, and how
// much of what else falls on the last place would; how near what it met first there was; and by how much the way there counted.
const STOPS_AT = 4065284u;
const STOP = 12u;
const STOPS = 4u;
// And a list of the ways of a frame that have something to tell: which one and of which frame, how far on it met something, and which
// triangle that is, or one of these.
const MET_AT = 4851716u;
const MET = 4u;
const MET_NOBODY = 0xffffffffu;
const MET_INSIDE = 0xfffffffeu;
// And of each part of the world that ways set out from, from where light came there of late: for each of so many ways into the world how
// bright it is, and from how many that is known.
const GUIDE_AT = 5113860u;
const GUIDES_ROOM = 16384u;
const GUIDE = 64u;
// And of each tile, twice as well, what is known of the light on the other surface that it has shown: two may share it, and it shows
// now one and now the other.
const ASIDE_AT = 6162436u;
// All ways there are, in eight bands from under to over, each as high as the others, and each band in eight sectors: so each of these
// fields is as wide as any other. Which one a way lies in, and a way in a field, so far up it and so far along.
fn field_of(way: vec3<f32>) -> u32 {
  let band = u32(clamp(way.z * 4.0 + 4.0, 0.0, 7.5));
  let steep = u32(abs(way.y) > abs(way.x));
  let half = select(steep, 3u - steep, way.x < 0.0);
  return 8u * band + select(half, 7u - half, way.y < 0.0);
}
fn way_in(field: u32, part: vec2<f32>) -> vec3<f32> {
  let z = (f32(field >> 3u) + part.x) * 0.25 - 1.0;
  let turn = (f32(field & 7u) + part.y) * 0.7853981633974483;
  return vec3<f32>(vec2<f32>(cos(turn), sin(turn)) * sqrt(max(1.0 - z * z, 0.0)), z);
}

fn glow_number(at: u32) -> f32 {
  return bitcast<f32>(glow_word(at));
}
fn glow_triple(at: u32) -> vec3<f32> {
  return bitcast<vec3<f32>>(glow_four(at).xyz);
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
fn aside_of(tile: u32, before: u32) -> u32 {
  return ASIDE_AT + PAST * (TILES * ((view.count + before) & 1u) + tile);
}
// Of the tiles every other one has its turn, like the fields of a chessboard: the `k`-th of a row, in a frame.
fn turn_of(k: vec2<u32>, count: u32) -> vec2<u32> {
  return vec2<u32>(2u * k.x + ((k.y + count) & 1u), k.y);
}
fn kept_of(tile: u32) -> u32 {
  return KEPT_AT + KEPT * tile;
}
fn walk_of(walker: u32) -> u32 {
  return WALK_AT + WALK * min(walker, WALKERS * BLOCKS_ROOM - 1u);
}
fn stop_of(walker: u32, k: u32) -> u32 {
  return STOPS_AT + STOP * (STOPS * min(walker, WALKERS * BLOCKS_ROOM - 1u) + k % STOPS);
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
  near: f32,
}
fn glow_at(at: u32) -> Glow {
  let place = glow_four(at);
  let told = glow_four(at + 4u);
  let a = unpack2x16float(told.x);
  let b = unpack2x16float(told.y);
  let c = unpack2x16float(told.z);
  let d = unpack2x16float(told.w);
  return Glow(bitcast<vec3<f32>>(place.xyz), opened_out(place.w), vec3<f32>(a, b.x), vec3<f32>(b.y, c), d.x, d.y);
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
// What a pixel is told of a tile, in four words, that a graphics processor reads at once: which way it looks, and how far before the eye
// the plane is that it lies in; the light that falls on it, by nine bits for each colour and five for all; and from which side more
// of it comes, as a share of how bright it is, with whether anybody is there.
fn told_in_four(it: Glow) -> vec4<u32> {
  if (it.many <= 0.0) {
    return vec4<u32>(0u);
  }
  let most = max(it.light.x, max(it.light.y, it.light.z));
  let steps = clamp(ceil(log2(max(most, 1e-9) * 1.002)), -15.0, 16.0);
  let light = vec3<u32>(clamp(it.light * exp2(9.0 - steps) + 0.5, vec3<f32>(0.0), vec3<f32>(511.0)));
  let lean = vec3<u32>(clamp(it.lean / max(brightness(it.light), 1e-9), vec3<f32>(-1.0), vec3<f32>(1.0)) * 511.0 + 512.0);
  return vec4<u32>(folded(it.normal), bitcast<u32>(dot(it.place - view.eye, it.normal)),
    light.x | (light.y << 9u) | (light.z << 18u) | (u32(steps + 15.0) << 27u), lean.x | (lean.y << 10u) | (lean.z << 20u) | (1u << 30u));
}
// The same light on a surface that looks another way; and, in `mirrored`, that which comes from around another way, of which nothing is
// lost to the ground.
struct Fall {
  light: vec3<f32>,
  mirrored: vec3<f32>,
}
fn falling_from(told: vec4<u32>, own: vec3<f32>, normal: vec3<f32>, mirror: vec3<f32>) -> Fall {
  let light = vec3<f32>(vec3<u32>(told.z, told.z >> 9u, told.z >> 18u) & vec3<u32>(511u)) * exp2(f32(told.z >> 27u) - 24.0);
  let lean = (vec3<f32>(vec3<u32>(told.w, told.w >> 10u, told.w >> 20u) & vec3<u32>(1023u)) - 511.5) / 511.0;
  let same = dot(normal, own);
  let out = dot(lean, own);
  return Fall(light * max(0.75 + 0.25 * same + 8.0 / 3.0 * (dot(lean, normal) - out * same), 0.0),
    light * max(1.0 + 8.0 / 3.0 * (dot(lean, mirror) - out * dot(mirror, own)), 0.0));
}
// How large a pixel is at a place, in metres for each metre that it is away.
fn pixel_wide() -> f32 {
  let tall = length(vec3<f32>(view.clip[0].y, view.clip[1].y, view.clip[2].y));
  return 2.0 / (tall * f32(view.size.y));
}
// And a tile, so far away.
fn tile_wide(far: f32) -> f32 {
  return far * pixel_wide() * f32(view.tile);
}
