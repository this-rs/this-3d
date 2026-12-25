const PLAIN = 69120u;

fn bytes_of(x: vec4<f32>) -> u32 {
  return pack4x8unorm(x / 255.0);
}
@compute @workgroup_size(6, 6)
fn spread_out(@builtin(global_invocation_id) id: vec3<u32>) {
  let page = id.z * PAGE;
  let to = id.z * PLAIN;
  for (var k = 0u; k < 4u; k++) {
    let y = 4u * id.y + k;
    let at = page + y * 72u + 2u * id.x;
    let color = colored(at);
    let metal = four(at + 3u * PLANE);
    for (var x = 0u; x < 4u; x++) {
      laid[to + y * 192u + 4u * id.x + x] = bytes_of(vec4<f32>(color[x], metal[x]));
    }
    let right = four(at + 4u * PLANE);
    let up = four(at + 5u * PLANE);
    let lean = to + 27648u + y * 128u + 2u * id.x;
    laid[lean] = bytes_of(vec4<f32>(right.x, up.x, right.y, up.y));
    laid[lean + 1u] = bytes_of(vec4<f32>(right.z, up.z, right.w, up.w));
    let rough = four(at + 6u * PLANE);
    let wide = four(at + 7u * PLANE);
    let grain = lean + 18432u;
    laid[grain] = bytes_of(vec4<f32>(rough.x, wide.x, rough.y, wide.y));
    laid[grain + 1u] = bytes_of(vec4<f32>(rough.z, wide.z, rough.w, wide.w));
    if (((id.x | id.y) & 1u) == 0u) {
      let half = 2u * id.y + k;
      laid[to + 64512u + half * 64u + id.x / 2u] = bytes_of(four(page + 8u * PLANE + half * 36u + id.x));
    }
  }
}
