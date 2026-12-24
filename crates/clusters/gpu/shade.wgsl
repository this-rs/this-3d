// The light of each pixel, from who is seen there.

@group(1) @binding(0) var<storage, read> visible: array<vec2<u32>>;
@group(1) @binding(1) var seen: texture_2d<u32>;

@vertex
fn whole(@builtin(vertex_index) k: u32) -> @builtin(position) vec4<f32> {
  return vec4<f32>(f32(k & 1u) * 4.0 - 1.0, f32(k >> 1u) * 4.0 - 1.0, 0.0, 1.0);
}

fn chance(k: u32) -> vec3<f32> {
  let h = (k ^ (k >> 15u)) * 0x9e3779b1u;
  return vec3<f32>(vec3<u32>(h, h >> 8u, h >> 16u) & vec3<u32>(255u)) / 255.0;
}

@fragment
fn shade(@builtin(position) at: vec4<f32>) -> @location(0) vec4<f32> {
  let who = textureLoad(seen, vec2<u32>(at.xy), 0).x;
  let ndc = vec2<f32>(at.x, -at.y) / vec2<f32>(view.size) * 2.0 + vec2<f32>(-1.0, 1.0);
  if (who == 0xffffffffu) {
    return vec4<f32>(mix(view.below.rgb, view.above.rgb, clamp(ndc.y * 0.5 + 0.5, 0.0, 1.0)), 1.0);
  }
  let item = visible[who >> 7u];
  let it = cluster_of(mesh_of(things[item.x].mesh), item.y);
  let rows = things[item.x].now;
  let corners = vec3<u32>(corner_of(it, who & 127u, 0u), corner_of(it, who & 127u, 1u), corner_of(it, who & 127u, 2u));
  // The share of each corner, from where they are around this pixel.
  var p: array<vec2<f32>, 3>;
  var n: array<vec3<f32>, 3>;
  for (var k = 0u; k < 3u; k++) {
    let q = view.clip * vec4<f32>(put(rows, place_of(it, corners[k])), 1.0);
    p[k] = q.xy - ndc * q.w;
    n[k] = unfolded(words[it.looks + corners[k] * select(1u, 2u, mesh_of(things[item.x].mesh).uv_step > 0.0)]);
  }
  let share = vec3<f32>(p[1].x * p[2].y - p[1].y * p[2].x, p[2].x * p[0].y - p[2].y * p[0].x, p[0].x * p[1].y - p[0].y * p[1].x);
  let part = share / (share.x + share.y + share.z);
  let normal = normalize(turned(rows, n[0] * part.x + n[1] * part.y + n[2] * part.z));
  if (view.show == 1u) {
    return vec4<f32>(chance(item.y * 31u + item.x) * (0.4 + 0.6 * max(dot(normal, view.sun.xyz), 0.0)), 1.0);
  }
  if (view.show == 2u) {
    return vec4<f32>(chance(who), 1.0);
  }
  if (view.show == 3u) {
    return vec4<f32>(normal * 0.5 + 0.5, 1.0);
  }
  let light = view.sunlight.rgb * max(dot(normal, view.sun.xyz), 0.0) + mix(view.below.rgb, view.above.rgb, normal.y * 0.5 + 0.5);
  return vec4<f32>(pow(vec3<f32>(0.55, 0.52, 0.48) * light, vec3<f32>(1.0 / 2.2)), 1.0);
}
