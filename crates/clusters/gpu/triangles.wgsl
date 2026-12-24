// The triangles of the clusters that were chosen, those of them that a pixel can see.

struct Count {
  groups: vec3<u32>,
  many: u32,
  first: u32,
  room: u32,
  late: u32,
  spare: u32,
}
// It begins as a drawing does: how many corners, one time, from the first on.
struct Drawing {
  corners: atomic<u32>,
  times: u32,
  start: u32,
  instance: u32,
  many: atomic<u32>,
  room: u32,
  spare: vec2<u32>,
}
@group(1) @binding(0) var<storage, read> lists: array<vec2<u32>>;
@group(1) @binding(1) var<storage, read> now: Count;
@group(1) @binding(2) var<storage, read_write> drawing: Drawing;
@group(1) @binding(3) var<storage, read_write> triangles: array<u32>;

// How far a corner may be put off when it is drawn, in pixels: it goes to the nearest of a grid, and the coarsest that there is
// has sixteen steps to a pixel.
const OFF = 0.04;

// Whether a triangle can cover the middle of a pixel, and with its face.
fn can_be_seen(a: vec3<f32>, b: vec3<f32>, c: vec3<f32>) -> bool {
  if (min(a.z, min(b.z, c.z)) < view.near) {
    return dot(a, cross(b, c)) > 0.0;
  }
  let size = vec2<f32>(view.size);
  let x = (vec3<f32>(a.x / a.z, b.x / b.z, c.x / c.z) * 0.5 + 0.5) * size.x;
  let y = (vec3<f32>(a.y / a.z, b.y / b.z, c.y / c.z) * 0.5 + 0.5) * size.y;
  let low = vec2<f32>(min(x.x, min(x.y, x.z)), min(y.x, min(y.y, y.z)));
  let high = vec2<f32>(max(x.x, max(x.y, x.z)), max(y.x, max(y.y, y.z)));
  // Beside the screen, or between the middles of the pixels.
  if (any(high < vec2<f32>(0.0)) || any(low > size) || any(floor(high - 0.5 + OFF) < ceil(low - 0.5 - OFF))) {
    return false;
  }
  let wide = high - low;
  return (x.y - x.x) * (y.z - y.x) - (y.y - y.x) * (x.z - x.x) > -OFF * (wide.x + wide.y);
}

var<workgroup> spots: array<vec3<f32>, 128>;
var<workgroup> kept: atomic<u32>;
var<workgroup> chosen: array<u32, 128>;
var<workgroup> start: u32;

@compute @workgroup_size(64)
fn sift(@builtin(workgroup_id) group: vec3<u32>, @builtin(local_invocation_index) local: u32) {
  let index = group.y * 64u + group.x;
  let there = index < min(now.many, now.room);
  let item = lists[now.first + select(0u, index, there)];
  let mesh = mesh_of(things[item.x].mesh);
  let it = cluster_of(mesh, item.y);
  let rows = things[item.x].now;
  if (there) {
    for (var v = local; v < it.vertices; v += 64u) {
      spots[v] = (view.clip * vec4<f32>(put(rows, place_of(it, v)), 1.0)).xyw;
    }
  }
  workgroupBarrier();
  if (there) {
    let size = vec2<f32>(view.size);
    for (var t = local; t < it.triangles; t += 64u) {
      let a = spots[corner_of(it, t, 0u)];
      let b = spots[corner_of(it, t, 1u)];
      let c = spots[corner_of(it, t, 2u)];
      if ((view.flags & FINE) != 0u && !can_be_seen(a, b, c)) {
        continue;
      }
      chosen[atomicAdd(&kept, 1u)] = t;
    }
  }
  workgroupBarrier();
  if (local == 0u) {
    let many = atomicLoad(&kept);
    let to = atomicAdd(&drawing.many, many);
    start = to;
    atomicAdd(&drawing.corners, 3u * (min(to + many, drawing.room) - min(to, drawing.room)));
  }
  let to = workgroupUniformLoad(&start);
  let many = atomicLoad(&kept);
  for (var k = local; k < many; k += 64u) {
    if (to + k < drawing.room) {
      triangles[to + k] = ((now.first + index) << 7u) | chosen[k];
    }
  }
}
