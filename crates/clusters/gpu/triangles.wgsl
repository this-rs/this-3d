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
  base: u32,
  instance: u32,
  many: atomic<u32>,
  room: u32,
  spare: u32,
}
@group(1) @binding(0) var<storage, read> drawn: array<Drawn>;
@group(1) @binding(1) var<storage, read> now: Count;
@group(1) @binding(2) var<storage, read_write> drawing: Drawing;
@group(1) @binding(3) var<storage, read_write> corners: array<u32>;
@group(1) @binding(4) var<storage, read_write> fronts: array<u32>;
fn front_four(at: u32) -> vec4<u32> {
  return vec4<u32>(fronts[4u * at], fronts[4u * at + 1u], fronts[4u * at + 2u], fronts[4u * at + 3u]);
}
// How many vertices that bones carry are drawn in this frame, and how many there is room for.
struct Load {
  groups: vec3<u32>,
  many: atomic<u32>,
  first: u32,
  room: u32,
  late: u32,
  spare: u32,
}
@group(1) @binding(5) var<storage, read_write> load: Load;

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
var<workgroup> begins: u32;
// That there was no room for the vertices of a cluster: then it is not drawn.
const NOWHERE = 0xffffffffu;

@compute @workgroup_size(64)
fn sift(@builtin(workgroup_id) group: vec3<u32>, @builtin(local_invocation_index) local: u32) {
  let index = group.y * 64u + group.x;
  var there = index < min(now.many, now.room);
  let own = now.first + select(0u, index, there);
  let it = drawn[own];
  if (BENDS) {
    if (local == 0u && there && hangs(it)) {
      let many = vertices_of(it.how);
      let to = atomicAdd(&load.many, many);
      begins = select(NOWHERE, to, to + many <= load.room);
      fronts[4u * borne_table() + own] = begins;
    }
    there = there && workgroupUniformLoad(&begins) != NOWHERE;
  }
  if (there) {
    let front = front_of(it.thing);
    if (hangs(it)) {
      let looks = looks_of(it);
      let wide = select(1u, 2u, mesh_of(things[it.thing].mesh).uv_step > 0.0);
      let to = 4u * borne_first() + 8u * begins;
      for (var v = local; v < vertices_of(it.how); v += 64u) {
        let at = vertex_of(it, v, things[it.thing].bones, unfolded(words[looks + v * wide]));
        spots[v] = vec4<f32>(at.spot, 1.0) * front;
        let spot = bitcast<vec3<u32>>(at.spot);
        let was = bitcast<vec3<u32>>(at.was);
        fronts[to + 8u * v] = spot.x;
        fronts[to + 8u * v + 1u] = spot.y;
        fronts[to + 8u * v + 2u] = spot.z;
        fronts[to + 8u * v + 3u] = turned_in(at.out);
        fronts[to + 8u * v + 4u] = was.x;
        fronts[to + 8u * v + 5u] = was.y;
        fronts[to + 8u * v + 6u] = was.z;
        if ((it.how & LAID_SO) != 0u) {
          fronts[to + 8u * v + 7u] = turned_in(way_carried(it, things[it.thing].bones, v));
        }
      }
    } else {
      for (var v = local; v < vertices_of(it.how); v += 64u) {
        spots[v] = vec4<f32>(place_of(it, v), 1.0) * front;
      }
    }
  }
  workgroupBarrier();
  if (there) {
    for (var t = local; t < triangles_of(it.how); t += 64u) {
      let a = spots[corner_of(it, t, 0u)];
      let b = spots[corner_of(it, t, 1u)];
      let c = spots[corner_of(it, t, 2u)];
      if ((view.flags & FINE) == 0u || can_be_seen(a, b, c)) {
        chosen[atomicAdd(&kept, 1u)] = t;
      }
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
  // A drawing works a corner out once for all triangles that name it alike. The first one says which triangle it is, and is
  // named by that; the others are named by the triangle that begins with them, if there is one: that has the number of the
  // vertex. Those that begin none come last.
  let told = words[mesh_of(things[it.thing].mesh).clusters + 16u * it.cluster + 14u];
  let led = vertices_of(it.how) - (told >> 25u);
  for (var k = local; k < many; k += 64u) {
    if (to + k < drawing.room) {
      let t = chosen[k];
      let b = corner_of(it, t, 1u);
      let c = corner_of(it, t, 2u);
      let at = 3u * (to + k);
      corners[at] = (own << 8u) | t;
      corners[at + 1u] = (own << 8u) | select(128u + b, b, b < led);
      corners[at + 2u] = (own << 8u) | select(128u + c, c, c < led);
    }
  }
}
