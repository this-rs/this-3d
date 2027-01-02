// A continuous mineral field inside the solid. Eight lattice values give both
// the colour and the analytic height gradient, even across a mesh or UV seam.
fn mineral_plane(cell: u32) -> vec4<f32> {
  let x = 0x8da6b343u;
  let y = 0xd8163841u;
  var h = vec4<u32>(cell) + vec4<u32>(0u, x, y, x + y);
  h = (h ^ (h >> vec4<u32>(15u))) * 0x9e3779b1u;
  h = (h ^ (h >> vec4<u32>(16u))) * 0x85ebca6bu;
  return vec4<f32>(h >> vec4<u32>(8u)) * (2.0 / 16777216.0) - 1.0;
}

fn mineral(p: vec3<f32>) -> vec4<f32> {
  let cell = bitcast<vec3<u32>>(vec3<i32>(floor(p)));
  let start = cell.x * 0x8da6b343u + cell.y * 0xd8163841u + cell.z * 0xcb1ab31fu;
  let low = mineral_plane(start);
  let high = mineral_plane(start + 0xcb1ab31fu);
  let f = fract(p);
  let w = f * f * (3.0 - 2.0 * f);
  let dw = 6.0 * f * (1.0 - f);
  let row = mix(low, high, w.z);
  let pair = mix(row.xz, row.yw, w.x);
  let diff = high - low;
  let dz = mix(diff.xz, diff.yw, w.x);
  let dx = row.yw - row.xz;
  return vec4<f32>(mix(pair.x, pair.y, w.y),
    dw * vec3<f32>(mix(dx.x, dx.y, w.y), pair.y - pair.x, mix(dz.x, dz.y, w.y)));
}

// Fade each octave before a pixel spans its cell. Return to the base material
// once not even the coarse structure can be resolved.
fn stone_band(p: vec3<f32>, width: f32, frequency: f32) -> vec4<f32> {
  let step = width * frequency;
  if (step >= 0.8) {
    return vec4<f32>(0.0);
  }
  return (1.0 - smoothstep(0.20, 0.80, step)) * mineral(p * frequency);
}

struct Stone {
  tint: vec3<f32>,
  slope: vec3<f32>,
  roughness: f32,
}

fn stone_at(p: vec3<f32>, width: f32) -> Stone {
  // Tilt the bedding planes and use different axes for the fine grains.
  let basis = mat3x3<f32>(vec3<f32>(0.8, 0.0, 0.6), vec3<f32>(0.36, 0.8, -0.48), vec3<f32>(-0.48, 0.6, 0.64));
  let q = basis * p;
  let bed = stone_band(q, width, 0.57);
  let grit = stone_band(p, width, 3.9);
  let sand = stone_band(q, width, 13.7);
  let chips = stone_band(p, width, 39.3);
  // Narrow seams follow a warped layer. Filter the seam separately from
  // its source field, since the width of a vein is only part of a cell.
  let warp = bed.x + 0.125 * grit.x + 0.05 * sand.x;
  let vein = (1.0 - smoothstep(0.012, 0.09, abs(warp + 0.12))) * (1.0 - smoothstep(0.025, 0.16, width));
  let grain = 0.32 * grit.x + 0.29 * sand.x + 0.23 * chips.x;
  let tone = 1.0 + grain + 0.42 * bed.x - 0.34 * vein;
  let oxide = vec3<f32>(0.17, 0.02, -0.14) * (bed.x + 0.5 * grit.x);
  let slope = (0.095 * bed.yzw + 0.16 * sand.yzw) * basis + 0.15 * grit.yzw + 0.21 * chips.yzw;
  return Stone(max(vec3<f32>(0.12), tone + oxide), slope, -0.14 * grain + 0.08 * vein);
}
