// What the pictures of a surface say of a pixel, looked up in the pages that hang there.

@group(1) @binding(11) var<storage, read> leaves: array<u32>;
@group(1) @binding(12) var colors: texture_2d_array<f32>;
@group(1) @binding(13) var bumps: texture_2d_array<f32>;
@group(1) @binding(14) var hollows: texture_2d_array<f32>;
@group(1) @binding(15) var levels: sampler;

struct Dressed {
  matter: Matter,
  // Which way it leans, along the picture, up it and out of it; how far the bumps agree that are too small for it; and how much of the
  // light from all around gets there.
  lean: vec3<f32>,
  agree: f32,
  hollow: f32,
}
// Which way a place leans, as long as the bumps agree there: of such ways there is a mean. And how rough it is.
fn bump_of(told: vec4<f32>) -> vec4<f32> {
  let n = told.xy * 2.0 - 1.0;
  return vec4<f32>(vec3<f32>(n, sqrt(max(1.0 - dot(n, n), 0.0))) * told.z, told.w);
}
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
  // Four to a layer, two by two.
  let layer = (held - 1u) >> 2u;
  let corner = vec2<f32>(vec2<u32>(held - 1u, (held - 1u) >> 1u) & vec2<u32>(1u)) * LEAF_WIDE;
  // The patch that the pixel shows, in texels of this level: which way it is the longer, how long and how wide.
  let texels = here.way * max(sides.size * exp2(-f32(level)), vec2<f32>(1.0));
  let dx = laid.right * texels;
  let dy = laid.down * texels;
  let longer = select(dy, dx, dot(dx, dx) >= dot(dy, dy));
  let long = max(length(longer), 1e-9);
  let narrow = abs(dx.x * dy.y - dx.y * dy.x) / long;
  let wide = max(narrow, long / MOST_ALONG);
  // Two looks across it, and along it twice as many as it is longer than wide, each a part of the patch wide: one between two texels of a
  // level is not the mean of what the pixel shows. None goes beyond the page: there another one hangs.
  let many = u32(clamp(ceil(long / wide - 0.01), 1.0, MOST_ALONG));
  let step = longer / f32(2u * many);
  let aside = 0.25 * narrow * vec2<f32>(-longer.y, longer.x) / long;
  let blur = log2(max(view.limits.y * wide, 1.0));
  var color = vec4<f32>(0.0);
  var bump = vec4<f32>(0.0);
  // Of a picture that is told from many frames each one takes a look out of four, beside those of the pixels around: that comes to the same.
  let some = select(1u, 4u, (view.flags & STEADY) != 0u);
  for (var k = (pixel.x + 2u * pixel.y + view.count) % some; k < 4u * many; k += some) {
    let off = step * (f32(k >> 1u) + 0.5 - f32(many)) + select(-aside, aside, (k & 1u) != 0u);
    let at = (corner + clamp(spot.at + off, vec2<f32>(1.0), vec2<f32>(LEAF_WIDE - 1.0))) / (2.0 * LEAF_WIDE);
    color += textureSampleLevel(colors, levels, at, layer, blur);
    bump += bump_of(textureSampleLevel(bumps, levels, at, layer, blur));
  }
  color *= f32(some) / f32(4u * many);
  bump *= f32(some) / f32(4u * many);
  out.matter.color *= color.rgb;
  out.matter.metal *= color.a;
  out.matter.roughness *= bump.a;
  out.agree = min(length(bump.xyz), 1.0);
  out.lean = bump.xyz / max(out.agree, 1e-6);
  out.hollow = textureSampleLevel(hollows, levels, (corner + spot.at) / (2.0 * LEAF_WIDE), layer, 0.0).x;
  return out;
}
// Which way the picture goes at a corner of a cluster, from its left to its right, where a file says so: bumps that were made of a finer
// surface were made for that. `crates/clusters/src/pack.rs` has the same.
const LAID_SO = 1u << 30u;
fn way_laid(it: Drawn, v: u32) -> vec3<f32> {
  let looks = looks_of(it);
  let n = unfolded(words[looks + 2u * v]);
  let side = normalize(select(vec3<f32>(-n.y, n.x, 0.0), vec3<f32>(0.0, -n.z, n.y), abs(n.x) < 0.5));
  let turn = f32((words[looks + 2u * vertices_of(it.how) + (v >> 1u)] >> (16u * (v & 1u))) & 0xffffu) * 9.587379924285257e-5;
  return side * cos(turn) + cross(n, side) * sin(turn);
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
