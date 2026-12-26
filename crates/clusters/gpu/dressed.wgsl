// What the pictures of a surface say of a pixel, looked up in the pages that hang there.

@group(1) @binding(11) var<storage, read> leaves: array<u32>;
@group(1) @binding(12) var colors: texture_2d_array<f32>;
@group(1) @binding(13) var leans: texture_2d_array<f32>;
@group(1) @binding(14) var grains: texture_2d_array<f32>;
@group(1) @binding(15) var hollows: texture_2d_array<f32>;
@group(1) @binding(16) var levels: sampler;

struct Dressed {
  matter: Matter,
  // Which way it leans, along the picture, up it and out of it; how far the bumps agree that are too small for it; and how much of the
  // light from all around gets there.
  lean: vec3<f32>,
  agree: f32,
  hollow: f32,
}
// A look at a page: its colour and how much of a metal it is; which way it leans, as long as the bumps agree there, for of such ways there is
// a mean; and how rough it is.
struct Look {
  color: vec4<f32>,
  bump: vec4<f32>,
}
fn look_at(square: Square, at: vec2<f32>) -> Look {
  // None goes beyond the page: there another one hangs.
  let own = on_sheet(square, clamp(at, vec2<f32>(1.0), vec2<f32>(LEAF_WIDE - 1.0)));
  let n = textureSampleLevel(leans, levels, own, square.layer, 0.0).xy * 2.0 - 1.0;
  let grain = textureSampleLevel(grains, levels, own, square.layer, 0.0).xy;
  let way = vec3<f32>(n, sqrt(max(1.0 - dot(n, n), 0.0)));
  return Look(textureSampleLevel(colors, levels, own, square.layer, 0.0), vec4<f32>(way * (1.0 - grain.y * grain.y), grain.x));
}
// How far one look is from the next at the most, in texels: what lies between two of them counts as much as what they are at.
const APART_ = 0.9;
// How many looks there are at once of a picture that is told from many frames; one more where the patch is long.
const LOOKS = 1u;
fn dressed(plain: Matter, laid: Laid, pixel: vec2<u32>) -> Dressed {
  var out = Dressed(plain, vec3<f32>(0.0, 0.0, 1.0), 1.0, 1.0);
  if (!is_dressed(plain.sides)) {
    return out;
  }
  let sides = sides_of(plain.sides);
  let here = inside(laid.at, sides.beyond);
  let large = large_levels(sides);
  var level = level_wanted(sides, laid.right, laid.down);
  var spot = spot_on(sides, level, here.at);
  var held = leaves[plain.leaf + spot.leaf];
  for (; held == 0u && level < large; level++) {
    spot = spot_on(sides, level + 1u, here.at);
    held = leaves[plain.leaf + spot.leaf];
  }
  if (held == 0u) {
    // Nothing of it has come yet.
    let mean = unpack4x8unorm(plain.mean);
    out.matter.color *= decoded(mean.rgb);
    out.matter.metal *= mean.a;
    return out;
  }
  let square = square_of(held);
  // The patch that the pixel shows, in texels of this level: which way it is the longer, how long and how wide.
  let texels = here.way * max(sides.size * exp2(-f32(level)), vec2<f32>(1.0));
  let dx = laid.right * texels;
  let dy = laid.down * texels;
  let longer = select(dy, dx, dot(dx, dx) >= dot(dy, dy));
  let long = max(length(longer), 1e-9);
  let narrow = abs(dx.x * dy.y - dx.y * dy.x) / long;
  var sum = Look(vec4<f32>(0.0), vec4<f32>(0.0));
  var many = 1u;
  if ((view.flags & STEADY) != 0u) {
    // Each frame is put aside by another part of a pixel: so one look comes to the whole patch in time. The others are as far from it and from
    // one another as they can be within the pixel, that has no end: what goes out on one side of it comes in on the other.
    many = select(LOOKS, LOOKS + 1u, long > 3.0 * max(narrow, 1.0));
    let goes = sign(beside_pixel(pixel)) * vec2<f32>(1.0, -1.0);
    let place = 0.5 - view.aside.xy;
    for (var k = 0u; k < many; k++) {
      let put = fract(place + f32(k) * vec2<f32>(1.0, f32(many - 1u)) / f32(many)) - place;
      let one = look_at(square, spot.at + dx * (goes.x * put.x) + dy * (goes.y * put.y));
      sum = Look(sum.color + one.color, sum.bump + one.bump);
    }
  } else {
    let across = u32(clamp(ceil(narrow / APART_), 2.0, 4.0));
    let along = u32(clamp(ceil(long / APART_), 2.0, 4.0 * MOST_ALONG));
    let aside = narrow * vec2<f32>(-longer.y, longer.x) / long;
    many = across * along;
    for (var k = 0u; k < many; k++) {
      let step = (vec2<f32>(vec2<u32>(k % along, k / along)) + 0.5) / vec2<f32>(vec2<u32>(along, across)) - 0.5;
      let one = look_at(square, spot.at + longer * step.x + aside * step.y);
      sum = Look(sum.color + one.color, sum.bump + one.bump);
    }
  }
  let color = sum.color / f32(many);
  let bump = sum.bump / f32(many);
  out.matter.color *= color.rgb;
  out.matter.metal *= color.a;
  out.matter.roughness *= bump.a;
  out.agree = min(length(bump.xyz), 1.0);
  out.lean = bump.xyz / max(out.agree, 1e-6);
  out.hollow = textureSampleLevel(hollows, levels, on_sheet(square, spot.at), square.layer, 0.0).x;
  return out;
}
// Which way the picture goes at a corner of a cluster, from its left to its right, where a file says so: bumps that were made of a finer
// surface were made for that. `crates/clusters/src/pack.rs` has the same.
fn way_laid(it: Drawn, v: u32) -> vec3<f32> {
  let looks = looks_of(it);
  let n = unfolded(words[looks + 2u * v]);
  let side = normalize(select(vec3<f32>(-n.y, n.x, 0.0), vec3<f32>(0.0, -n.z, n.y), abs(n.x) < 0.5));
  let turn = f32((words[looks + 2u * vertices_of(it.how) + (v >> 1u)] >> (16u * (v & 1u))) & 0xffffu) * 9.587379924285257e-5;
  return side * cos(turn) + cross(n, side) * sin(turn);
}
// And as its bones have it.
fn way_carried(it: Drawn, base: u32, v: u32) -> vec3<f32> {
  let way = way_laid(it, v);
  if (base == 0u) {
    return way;
  }
  return turned(carrying(it, v, base, false), way);
}
// The normal of a surface that leans so where those ways are told, one to a column, as the normals of the corners are; `mirrored` is whether
// the picture lies on it as in a mirror.
fn leaning_so(normal: vec3<f32>, lean: vec3<f32>, ways: mat3x3<f32>, normals: mat3x3<f32>, part: vec3<f32>, mirrored: bool) -> vec3<f32> {
  let right = normalize(ways * part);
  let up = normalize(mat3x3<f32>(cross(normals[0], ways[0]), cross(normals[1], ways[1]), cross(normals[2], ways[2])) * part);
  return normalize(right * lean.x + select(up, -up, mirrored) * lean.y + normal * lean.z);
}
fn is_mirrored(normal: vec3<f32>, b: vec3<f32>, c: vec3<f32>, laid_b: vec2<f32>, laid_c: vec2<f32>) -> bool {
  let p = cross(c, normal);
  let q = cross(normal, b);
  return dot(cross(normal, p * laid_b.x + q * laid_c.x), p * laid_b.y + q * laid_c.y) > 0.0;
}
// And where nothing is told: `edges` are two sides of the triangle, and `laid` how far they go in the picture. The picture goes
// down from its top, and what leans up it leans the other way.
fn leaning(normal: vec3<f32>, lean: vec3<f32>, b: vec3<f32>, c: vec3<f32>, laid_b: vec2<f32>, laid_c: vec2<f32>) -> vec3<f32> {
  let p = cross(c, normal);
  let q = cross(normal, b);
  let u = p * laid_b.x + q * laid_c.x;
  let v = p * laid_b.y + q * laid_c.y;
  let long = max(dot(u, u), dot(v, v));
  if (long == 0.0) {
    return normal;
  }
  let most = 1.0 / sqrt(long);
  return normalize(u * (most * lean.x) - v * (most * lean.y) + normal * lean.z);
}
