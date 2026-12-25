// What the pictures of a surface say of a pixel, looked up in the pages that hang there.

@group(1) @binding(11) var<storage, read> leaves: array<u32>;
@group(1) @binding(12) var colors: texture_2d_array<f32>;
@group(1) @binding(13) var bumps: texture_2d_array<f32>;
@group(1) @binding(14) var hollows: texture_2d_array<f32>;
@group(1) @binding(15) var along: sampler;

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
fn dressed(plain: Matter, laid: Laid) -> Dressed {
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
  let at = (corner + spot.at) / (2.0 * LEAF_WIDE);
  let finer = here.way * max(sides.size * exp2(-f32(level)), vec2<f32>(1.0)) / (2.0 * LEAF_WIDE);
  // At four places of the pixel, for one between two texels of a level is not the mean of what the pixel shows.
  let dx = laid.right * finer;
  let dy = laid.down * finer;
  let p = 0.25 * (dx + dy);
  let q = 0.25 * (dx - dy);
  let right = view.limits.y * dx;
  let down = view.limits.y * dy;
  let color = 0.25 * (textureSampleGrad(colors, along, at + p, layer, right, down) + textureSampleGrad(colors, along, at - p, layer, right, down)
    + textureSampleGrad(colors, along, at + q, layer, right, down) + textureSampleGrad(colors, along, at - q, layer, right, down));
  let bump = 0.25 * (bump_of(textureSampleGrad(bumps, along, at + p, layer, right, down)) + bump_of(textureSampleGrad(bumps, along, at - p, layer, right, down))
    + bump_of(textureSampleGrad(bumps, along, at + q, layer, right, down)) + bump_of(textureSampleGrad(bumps, along, at - q, layer, right, down)));
  out.matter.color *= color.rgb;
  out.matter.metal *= color.a;
  out.matter.roughness *= bump.a;
  out.agree = min(length(bump.xyz), 1.0);
  out.lean = bump.xyz / max(out.agree, 1e-6);
  out.hollow = textureSampleLevel(hollows, along, at, layer, 0.0).x;
  return out;
}
// The normal of a surface that leans so: `edges` are two sides of the triangle, and `laid` how far they go in the picture. The picture goes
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
