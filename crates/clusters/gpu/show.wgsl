// From light to the colours of a screen.

@group(1) @binding(0) var steady: texture_2d<f32>;

@vertex
fn whole(@builtin(vertex_index) k: u32) -> @builtin(position) vec4<f32> {
  return vec4<f32>(f32(k & 1u) * 4.0 - 1.0, f32(k >> 1u) * 4.0 - 1.0, 0.0, 1.0);
}
@fragment
fn show(@builtin(position) at: vec4<f32>) -> @location(0) vec4<f32> {
  return vec4<f32>(encoded(textureLoad(steady, vec2<u32>(at.xy), 0).rgb), 1.0);
}
