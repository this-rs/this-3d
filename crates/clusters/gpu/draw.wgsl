// Who is seen at each pixel: which cluster of those that are drawn, and which triangle of it.

@group(1) @binding(0) var<storage, read> drawn: array<Drawn>;
@group(1) @binding(1) var<storage, read> fronts: array<vec4<u32>>;
fn front_four(at: u32) -> vec4<u32> {
  return fronts[at];
}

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
  var spot = vec3<f32>(0.0);
  if (hangs(it)) {
    spot = bitcast<vec3<f32>>(front_four(borne_of(name >> 8u) + 2u * v).xyz);
  } else {
    spot = place_of(it, v);
  }
  let p = vec4<f32>(spot, 1.0) * front_of(it.thing);
  return Corner(vec4<f32>(p.xy, view.near, p.z), ((name >> 8u) << 7u) | (k & 127u));
}

@fragment
fn who(it: Corner) -> @location(0) u32 {
  return it.who;
}
