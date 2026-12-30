// From light to the colours of a screen, by the curves of a scene, as the tracer has them (`crates/optics/src/air.rs`).

// Stephen Hill's fit of the reference rendering and output transforms, 1/0.6 brighter.
fn aces(c: vec3<f32>) -> vec3<f32> {
  let v = c / 0.6 * mat3x3<f32>(0.59719, 0.35458, 0.04823, 0.07600, 0.90834, 0.01566, 0.02840, 0.13383, 0.83777);
  let a = v * (v + 0.0245786) - 0.000090537;
  let b = v * (0.983729 * v + 0.4329510) + 0.238081;
  return a / b * mat3x3<f32>(1.60475, -0.53108, -0.07367, -0.10208, 1.10813, -0.00605, -0.00327, -0.07276, 1.07602);
}
// The neutral curve of Khronos: what is under four fifths stays as it is.
fn neutral(light: vec3<f32>) -> vec3<f32> {
  const START = 0.8 - 0.04;
  let low = min(light.r, min(light.g, light.b));
  let c = light - select(0.04, low - 6.25 * low * low, low < 0.08);
  let peak = max(c.r, max(c.g, c.b));
  if (peak < START) {
    return c;
  }
  let rest = 1.0 - START;
  let lower = 1.0 - rest * rest / (peak + rest - START);
  return mix(c * (lower / peak), vec3<f32>(lower), 1.0 - 1.0 / (0.15 * (peak - lower) + 1.0));
}
// Troy Sobotka's AgX, by the polynomial of Benjamin Wrensch and the primaries of Rec. 2020.
// Explicit extended display domain. The existing AgX high stop is a finite
// destination, not a hard clip of scene radiance. Map stops above unit diffuse
// white by a rational shoulder; retain the exact linear ratios and all values
// below the knee. Its derivative in stops is 1 at the knee, positive above.
const AGX_HIGH_STOP = 4.026069;
fn photographic_range(inset: vec3<f32>) -> vec3<f32> {
  let peak = max(inset.r, max(inset.g, inset.b));
  if (peak <= 1.0) {
    return inset;
  }
  let stops = log2(peak);
  let mapped = AGX_HIGH_STOP * stops / (AGX_HIGH_STOP + stops);
  return inset * exp2(mapped - stops);
}
fn agx_with_range(c: vec3<f32>, extended: bool) -> vec3<f32> {
  let wide = c * mat3x3<f32>(0.6274, 0.3293, 0.0433, 0.0691, 0.9195, 0.0113, 0.0164, 0.0880, 0.8956);
  let inset = wide * mat3x3<f32>(0.856627153315983, 0.0951212405381588, 0.0482516061458583, 0.137318972929847, 0.761241990602591,
    0.101439036467562, 0.11189821299995, 0.0767994186031903, 0.811302368396859);
  const LEAST = -12.47393;
  const MOST = AGX_HIGH_STOP;
  var ranged = inset;
  if (extended) {
    ranged = photographic_range(inset);
  }
  let x = clamp((log2(max(ranged, vec3<f32>(1e-10))) - LEAST) / (MOST - LEAST), vec3<f32>(0.0), vec3<f32>(1.0));
  let x2 = x * x;
  let x4 = x2 * x2;
  let curve = 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232;
  let outset = curve * mat3x3<f32>(1.1271005818144368, -0.11060664309660323, -0.016493938717834573, -0.1413297634984383, 1.157823702216272,
    -0.016493938717834257, -0.14132976349843826, -0.11060664309660294, 1.2519364065950405);
  return pow(max(outset, vec3<f32>(0.0)), vec3<f32>(2.2)) * mat3x3<f32>(1.6605, -0.5876, -0.0728, -0.1246, 1.1329, -0.0083, -0.0182, -0.1006, 1.1187);
}
fn agx(c: vec3<f32>) -> vec3<f32> {
  return agx_with_range(c, false);
}
fn toned(light: vec3<f32>) -> vec3<f32> {
  let c = light * view.exposure;
  switch view.tone {
    case 1u: { return c; }
    case 2u: { return c / (1.0 + c); }
    case 3u: { return aces(c); }
    case 4u: { return neutral(c); }
    case 5u: { return agx(c); }
    default: { return light; }
  }
}

@group(1) @binding(9) var<storage, read> eye: Eye;
// What a lens spills over a place of the picture, by the curve that goes through no corner of the grid.
fn spilled(uv: vec2<f32>) -> vec3<f32> {
  let at = uv * vec2<f32>(f32(ACROSS), f32(DOWN)) - 0.5;
  let f = fract(at);
  let low = vec2<i32>(floor(at)) - 1;
  var x = array<f32, 4>(pow(1.0 - f.x, 3.0), 4.0 + 3.0 * f.x * f.x * (f.x - 2.0), 1.0 + 3.0 * f.x * (1.0 + f.x * (1.0 - f.x)), f.x * f.x * f.x);
  var y = array<f32, 4>(pow(1.0 - f.y, 3.0), 4.0 + 3.0 * f.y * f.y * (f.y - 2.0), 1.0 + 3.0 * f.y * (1.0 + f.y * (1.0 - f.y)), f.y * f.y * f.y);
  var sum = vec3<f32>(0.0);
  for (var k = 0; k < 16; k++) {
    let own = vec2<u32>(clamp(low + vec2<i32>(k % 4, k / 4), vec2<i32>(0), vec2<i32>(i32(ACROSS), i32(DOWN)) - 1));
    sum += eye.cells[CELLS + own.y * ACROSS + own.x].rgb * (x[k % 4] * y[k / 4]);
  }
  return sum / 36.0;
}
// One part in fifteen of the light goes astray in a lens; towards the corners less of it gets through; and film has more contrast than what
// it is held to, or everything in it would look as through a mist.
const ASTRAY = 0.065;
// Display-referred contrast around an invariant 18% grey. The old unbounded power gain
// reached display white before the film did. A power of odds has both a dark and a white
// shoulder; it is monotone and fixes black, the pivot and white. Keep the colour direction
// in the constant-luminance plane and reduce saturation only as much as the gamut requires.
fn photographic_contrast(c: vec3<f32>) -> vec3<f32> {
  const PIVOT = 0.18;
  const GAMMA = 1.16;
  let grey = dot(c, vec3<f32>(0.2126, 0.7152, 0.0722));
  let g = clamp(grey, 0.0, 1.0);
  if (g == 0.0 || g == 1.0) {
    return vec3<f32>(g);
  }
  let a = pow(g, GAMMA);
  let b = pow(1.0 - g, GAMMA) * pow(PIVOT / (1.0 - PIVOT), GAMMA - 1.0);
  let y = a / (a + b);
  let chroma = 1.12 * (c - vec3<f32>(grey));
  var share = 1.0;
  for (var k = 0u; k < 3u; k++) {
    let d = chroma[k];
    if (d > 0.0) {
      share = min(share, (1.0 - y) / d);
    } else if (d < 0.0) {
      share = min(share, -y / d);
    }
  }
  // The range is guaranteed by share; clamp only rounding at the display endpoints.
  return clamp(vec3<f32>(y) + share * chroma, vec3<f32>(0.0), vec3<f32>(1.0));
}
fn photographed(light: vec3<f32>, uv: vec2<f32>) -> vec3<f32> {
  if (!(eye.long > 0.0)) {
    return agx_with_range(light * view.exposure, view.tone == PHOTOGRAPH_HDR);
  }
  let at = (uv - 0.5) * vec2<f32>(view.outer) / view.focal;
  let slant = 1.0 / (1.0 + dot(at, at));
  let c = agx_with_range(mix(light, spilled(uv), ASTRAY) * eye.gain * (view.exposure * mix(1.0, slant * slant, 0.6)), view.tone == PHOTOGRAPH_HDR);
  return photographic_contrast(c);
}

// What a pixel of the screen shows.
fn shown(light: vec3<f32>, uv: vec2<f32>) -> vec4<f32> {
  if (view.show != 0u) {
    return vec4<f32>(encoded(light), 1.0);
  }
  if (view.tone != PHOTOGRAPH && view.tone != PHOTOGRAPH_HDR) {
    return vec4<f32>(encoded(toned(light)), 1.0);
  }
  // A screen has few steps in the dark: which one a pixel takes is left to chance, or one would see where each ends.
  let at = vec2<u32>(uv * vec2<f32>(view.outer));
  var h = (at.x * 0x9E3779B1u) ^ (at.y * 0x85EBCA77u) ^ (view.count * 0xC2B2AE3Du);
  h = (h ^ (h >> 15u)) * 0x2C1B3C6Du;
  h ^= h >> 13u;
  let chance = (f32(h & 0xffffu) + f32(h >> 16u)) / 65535.0 - 1.0;
  return vec4<f32>(encoded(photographed(light, uv)) + chance / 255.0, 1.0);
}
