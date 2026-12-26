// Who is seen at each pixel: which cluster of those that are drawn, and which triangle of it.

@group(1) @binding(0) var<storage, read> drawn: array<Drawn>;
@group(1) @binding(1) var<storage, read> fronts: array<mat3x4<f32>>;

struct Corner {
  @builtin(position) at: vec4<f32>,
  @location(0) @interpolate(flat) who: u32,
}

// A corner is named by its cluster, and by the triangle that it is the first of, or by its vertex.
@vertex
fn corner(@builtin(vertex_index) name: u32) -> Corner {
  let it = drawn[name >> 8u];
  let k = name & 255u;
  var v = k - 128u;
  if (k < 128u) {
    v = corner_of(it, k, 0u);
  }
  let p = vec4<f32>(place_of(it, v), 1.0) * fronts[it.thing];
  return Corner(vec4<f32>(p.xy, view.near, p.z), ((name >> 8u) << 7u) | (k & 127u));
}

@fragment
fn who(it: Corner) -> @location(0) u32 {
  return it.who;
}
