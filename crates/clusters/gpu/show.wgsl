// From light to the colours of a screen, by the curves of a scene, as the tracer has them (`crates/optics/src/air.rs`).

@group(1) @binding(0) var steady: texture_2d<f32>;

@vertex
fn whole(@builtin(vertex_index) k: u32) -> @builtin(position) vec4<f32> {
  return vec4<f32>(f32(k & 1u) * 4.0 - 1.0, f32(k >> 1u) * 4.0 - 1.0, 0.0, 1.0);
}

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
fn agx(c: vec3<f32>) -> vec3<f32> {
  let wide = c * mat3x3<f32>(0.6274, 0.3293, 0.0433, 0.0691, 0.9195, 0.0113, 0.0164, 0.0880, 0.8956);
  let inset = wide * mat3x3<f32>(0.856627153315983, 0.0951212405381588, 0.0482516061458583, 0.137318972929847, 0.761241990602591,
    0.101439036467562, 0.11189821299995, 0.0767994186031903, 0.811302368396859);
  const LEAST = -12.47393;
  const MOST = 4.026069;
  let x = clamp((log2(max(inset, vec3<f32>(1e-10))) - LEAST) / (MOST - LEAST), vec3<f32>(0.0), vec3<f32>(1.0));
  let x2 = x * x;
  let x4 = x2 * x2;
  let curve = 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232;
  let outset = curve * mat3x3<f32>(1.1271005818144368, -0.11060664309660323, -0.016493938717834573, -0.1413297634984383, 1.157823702216272,
    -0.016493938717834257, -0.14132976349843826, -0.11060664309660294, 1.2519364065950405);
  return pow(max(outset, vec3<f32>(0.0)), vec3<f32>(2.2)) * mat3x3<f32>(1.6605, -0.5876, -0.0728, -0.1246, 1.1329, -0.0083, -0.0182, -0.1006, 1.1187);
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

@fragment
fn show(@builtin(position) at: vec4<f32>) -> @location(0) vec4<f32> {
  let light = textureLoad(steady, vec2<u32>(at.xy), 0).rgb;
  return vec4<f32>(encoded(select(toned(light), light, view.show != 0u)), 1.0);
}
