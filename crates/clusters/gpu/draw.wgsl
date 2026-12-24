// Who is seen at each pixel: which cluster of those that were chosen, and which triangle of it.

@group(1) @binding(0) var<storage, read> visible: array<vec2<u32>>;
@group(1) @binding(1) var<storage, read> triangles: array<u32>;

struct Corner {
  @builtin(position) at: vec4<f32>,
  @location(0) @interpolate(flat) who: u32,
}

@vertex
fn corner(@builtin(vertex_index) index: u32) -> Corner {
  let who = triangles[index / 3u];
  let item = visible[who >> 7u];
  let it = cluster_of(mesh_of(things[item.x].mesh), item.y);
  let p = place_of(it, corner_of(it, who & 127u, index % 3u));
  return Corner(view.clip * vec4<f32>(put(things[item.x].now, p), 1.0), who);
}

@fragment
fn who(it: Corner) -> @location(0) u32 {
  return it.who;
}
