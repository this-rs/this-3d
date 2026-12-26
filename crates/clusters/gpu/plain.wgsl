// What is told on pages that were opened, as the textures that they hang in have it, for a copy: four texels across and down by each
// invocation. Here they are as they are; `press.wgsl` makes less of them where a graphics processor can read that.

@group(1) @binding(0) var<storage, read> planes: array<u32>;
@group(1) @binding(1) var<storage, read_write> laid: array<u32>;

const PLANE = 10368u;
const PAGE = 85536u;

// Four texels of a plane, one beside the other: `at` is where the first two are.
fn four(at: u32) -> vec4<f32> {
  let a = planes[at];
  let b = planes[at + 1u];
  return clamp(vec4<f32>(vec4<u32>(a & 0xffffu, a >> 16u, b & 0xffffu, b >> 16u)) / 64.0 - 512.0, vec4<f32>(-255.0), vec4<f32>(255.0));
}
// The colour of four texels: how much light there is, how much redder it is than blue, and greener than both.
fn colored(at: u32) -> mat4x3<f32> {
  let green = four(at + 2u * PLANE);
  let rest = four(at) - 0.5 * green;
  let red = four(at + PLANE);
  let blue = rest - 0.5 * red;
  return clamped(transpose(mat3x4<f32>(blue + red, rest + green, blue)));
}
fn clamped(own: mat4x3<f32>) -> mat4x3<f32> {
  let low = vec3<f32>(0.0);
  let high = vec3<f32>(255.0);
  return mat4x3<f32>(clamp(own[0], low, high), clamp(own[1], low, high), clamp(own[2], low, high), clamp(own[3], low, high));
}
