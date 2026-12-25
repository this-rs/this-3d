// Where the screen has more pixels than are drawn, several of them look at the same nine that were: what these tell of themselves is
// asked once, for each that was drawn, and not by each of the screen.

@group(1) @binding(0) var light: texture_2d<f32>;
@group(1) @binding(1) var moved: texture_2d<f32>;
@group(1) @binding(2) var depth: texture_depth_2d;

@vertex
fn whole(@builtin(vertex_index) k: u32) -> @builtin(position) vec4<f32> {
  return vec4<f32>(f32(k & 1u) * 4.0 - 1.0, f32(k >> 1u) * 4.0 - 1.0, 0.0, 1.0);
}

struct Told {
  @location(0) mean: vec4<f32>,
  @location(1) spread: vec4<f32>,
}
@fragment
fn around(@builtin(position) at: vec4<f32>) -> Told {
  let own = vec2<i32>(at.xy);
  let told = told_by(nine_around(own, at.xy), own);
  return Told(vec4<f32>(told.mean, told.motion.x), vec4<f32>(told.spread, told.motion.y));
}
