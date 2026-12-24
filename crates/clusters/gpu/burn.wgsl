// Draws the clusters that stand in the light of a page into it, by hand: triangles of a few texels, of which only the height towards
// the sun is kept, and the highest at each texel.

struct Count {
  groups: vec3<u32>,
  many: u32,
  first: u32,
  room: u32,
  late: u32,
  spare: u32,
}
struct Cast {
  low: vec3<f32>,
  how: u32,
  corners: u32,
  places: u32,
  page: u32,
  closed: u32,
  front: mat3x4<f32>,
}
struct Pages {
  owners: array<Owner, 4096>,
  free: array<u32, 4096>,
  idle: array<u32, 4096>,
  fresh: array<u32, 4096>,
}
@group(1) @binding(0) var<storage, read> casts: array<Cast>;
@group(1) @binding(1) var<storage, read> now: Count;
@group(1) @binding(2) var<storage, read> pages: Pages;
@group(1) @binding(3) var<storage, read_write> atlas: array<atomic<u32>>;

const TEXELS = 16384u;

@compute @workgroup_size(256)
fn scrub(@builtin(workgroup_id) group: vec3<u32>, @builtin(local_invocation_index) local: u32) {
  atomicStore(&atlas[pages.fresh[group.y] * TEXELS + group.x * 256u + local], 0u);
}

var<workgroup> spots: array<vec3<f32>, 128>;
var<workgroup> large: array<u32, 128>;
var<workgroup> many_large: atomic<u32>;

// A triangle on the texels of a page: its corners, which texels it can touch, and how its height goes across them.
struct Patch {
  a: vec3<f32>,
  b: vec3<f32>,
  c: vec3<f32>,
  low: vec2<i32>,
  high: vec2<i32>,
  slope: vec2<f32>,
  least: f32,
  most: f32,
  there: bool,
}
fn patch_of(own: Drawn, closed: bool, t: u32) -> Patch {
  var it: Patch;
  it.a = spots[corner_of(own, t, 0u)];
  it.b = spots[corner_of(own, t, 1u)];
  it.c = spots[corner_of(own, t, 2u)];
  let ab = it.b - it.a;
  let ac = it.c - it.a;
  let area = ab.x * ac.y - ab.y * ac.x;
  if (area == 0.0 || (closed && area < 0.0)) {
    return it;
  }
  if (area < 0.0) {
    let b = it.b;
    it.b = it.c;
    it.c = b;
  }
  let low = min(it.a.xy, min(it.b.xy, it.c.xy));
  let high = max(it.a.xy, max(it.b.xy, it.c.xy));
  // Texels whose middle is in it, and a hair more, so that two that meet leave nothing between them.
  it.low = vec2<i32>(clamp(ceil(low - 0.501), vec2<f32>(0.0), vec2<f32>(128.0)));
  it.high = vec2<i32>(clamp(floor(high - 0.499), vec2<f32>(-1.0), vec2<f32>(127.0)));
  it.there = all(it.low <= it.high);
  it.slope = vec2<f32>(ab.z * ac.y - ac.z * ab.y, ac.z * ab.x - ab.z * ac.x) / area;
  it.least = min(it.a.z, min(it.b.z, it.c.z));
  it.most = max(it.a.z, max(it.b.z, it.c.z));
  return it;
}
// The part of a row that is in it.
fn span_of(it: Patch, row: i32) -> vec2<i32> {
  let y = f32(row) + 0.5;
  var low = f32(it.low.x);
  var high = f32(it.high.x);
  var p = array<vec2<f32>, 3>(it.a.xy, it.b.xy, it.c.xy);
  for (var k = 0u; k < 3u; k++) {
    let start = p[k];
    let along = p[(k + 1u) % 3u] - start;
    // On its left, whoever goes around with the triangle on that side.
    if (abs(along.y) < 1e-6) {
      if (along.x * (y - start.y) < -1e-3 * abs(along.x)) {
        return vec2<i32>(1, 0);
      }
      continue;
    }
    let x = start.x + along.x * (y - start.y) / along.y - 0.5;
    if (along.y > 0.0) {
      high = min(high, floor(x + 1e-3));
    } else {
      low = max(low, ceil(x - 1e-3));
    }
  }
  return vec2<i32>(i32(low), i32(high));
}
fn fill(it: Patch, page: u32, row: i32) {
  let span = span_of(it, row);
  for (var x = span.x; x <= span.y; x++) {
    let h = it.a.z + dot(it.slope, vec2<f32>(f32(x), f32(row)) + 0.5 - it.a.xy);
    atomicMax(&atlas[page * TEXELS + u32(row) * WIDE + u32(x)], height_of(clamp(h, it.least, it.most)));
  }
}

@compute @workgroup_size(64)
fn burn(@builtin(workgroup_id) group: vec3<u32>, @builtin(local_invocation_index) local: u32) {
  let index = group.y * 64u + group.x;
  let there = index < min(now.many, now.room);
  let cast_ = casts[now.first + select(0u, index, there)];
  let own = Drawn(cast_.low, cast_.how, cast_.corners, cast_.places, 0u, 0u);
  if (there) {
    for (var v = local; v < vertices_of(own.how); v += 64u) {
      spots[v] = vec4<f32>(place_of(own, v), 1.0) * cast_.front;
    }
  }
  workgroupBarrier();
  if (there) {
    for (var t = local; t < triangles_of(own.how); t += 64u) {
      let it = patch_of(own, cast_.closed == 1u, t);
      if (!it.there) {
        continue;
      }
      // Those that have many rows are done by all together.
      if (it.high.y - it.low.y > 7) {
        large[atomicAdd(&many_large, 1u)] = t;
        continue;
      }
      for (var row = it.low.y; row <= it.high.y; row++) {
        fill(it, cast_.page, row);
      }
    }
  }
  workgroupBarrier();
  let many = atomicLoad(&many_large);
  for (var k = 0u; k < many; k++) {
    let it = patch_of(own, cast_.closed == 1u, large[k]);
    for (var row = it.low.y + i32(local); row <= it.high.y; row += 64) {
      fill(it, cast_.page, row);
    }
  }
}
