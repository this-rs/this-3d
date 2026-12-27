// Draws the clusters that stand in the light of a page into it, by hand: triangles of a few texels, of which only the height towards
// the sun is kept, and the highest at each texel; for a lamp, how near they are to it, one divided by how far.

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
  at: u32,
  corners: u32,
  page: u32,
  kind: u32,
  front: mat3x4<f32>,
}
struct Pages {
  owners: array<Owner, 4096>,
  free: array<u32, 4096>,
  idle: array<u32, 4096>,
  fresh: array<u32, 4096>,
  parts: array<u32, 4096>,
}
@group(1) @binding(0) var<storage, read> casts: array<Cast>;
@group(1) @binding(1) var<storage, read> now: Count;
@group(1) @binding(2) var<storage, read> pages: Pages;
@group(1) @binding(3) var<storage, read_write> atlas: array<atomic<u32>>;
// What moves is drawn on pages of its own, that are laid over the others in each frame. Before them it is told for each page of the atlas where
// that is: a bit for each square of sixteen by sixteen texels that something of it touches, and the same as it was before this frame.
@group(1) @binding(5) var<storage, read_write> aside: array<atomic<u32>>;

const TEXELS = 16384u;

@compute @workgroup_size(256)
fn scrub(@builtin(workgroup_id) group: vec3<u32>, @builtin(local_invocation_index) local: u32) {
  atomicStore(&atlas[pages.fresh[group.y] * TEXELS + group.x * 256u + local], 0u);
}

// Once all of them are drawn, they go to where a pixel looks them up: four texels at a time, that a graphics processor reads as one.
@group(1) @binding(4) var sheet: texture_storage_2d<r32uint, write>;
@compute @workgroup_size(256)
fn lay(@builtin(workgroup_id) group: vec3<u32>, @builtin(local_invocation_index) local: u32) {
  let page = pages.fresh[group.y];
  let at = group.x * 256u + local;
  textureStore(sheet, sheet_at(page) + vec2<u32>(at % WIDE, at / WIDE), vec4<u32>(atomicLoad(&atlas[page * TEXELS + at])));
}

// What moves goes over what stands: whichever is higher, or nearer to the lamp. Only where it is and where it was a frame ago is there anything to do;
// and what it was drawn on is left as it was found, with nothing on it.
@compute @workgroup_size(256)
fn lay_over(@builtin(workgroup_id) group: vec3<u32>, @builtin(local_invocation_index) local: u32) {
  let page = pages.parts[group.y] & 0xffffu;
  let marks = 4u * page + (group.x >> 5u);
  let bit = 1u << (group.x & 31u);
  let is_here = (atomicLoad(&aside[marks]) & bit) != 0u;
  if (!is_here && (atomicLoad(&aside[marks + 2u]) & bit) == 0u) {
    return;
  }
  let at = 16u * vec2<u32>(group.x & 7u, group.x >> 3u) + vec2<u32>(local & 15u, local >> 4u);
  var told = atomicLoad(&atlas[page * TEXELS + at.y * WIDE + at.x]);
  if (is_here) {
    told = max(told, atomicExchange(&aside[(pages.parts[group.y] >> 16u) * TEXELS + at.y * WIDE + at.x], 0u));
  }
  textureStore(sheet, sheet_at(page) + at, vec4<u32>(told));
}

// Where the corners of a cluster are: x, y and how high they are, or, for a lamp, x and y as often as they are far, and how far.
var<workgroup> spots: array<vec3<f32>, 128>;
var<workgroup> large: array<vec2<u32>, 256>;
var<workgroup> many_large: atomic<u32>;
// The squares that a cluster touches, of what moves.
var<workgroup> touched: array<atomic<u32>, 2>;

// A triangle on the texels of a page: its corners, which texels it can touch, and how its height goes across them, from one place on.
struct Patch {
  a: vec3<f32>,
  b: vec3<f32>,
  c: vec3<f32>,
  low: vec2<i32>,
  high: vec2<i32>,
  start: vec3<f32>,
  slope: vec2<f32>,
  least: f32,
  most: f32,
  there: bool,
  // Its three edges, told for any row at once: where each is on the row of texels, and whether the triangle begins there or ends there.
  from_x: vec3<f32>,
  from_y: vec3<f32>,
  step: vec3<f32>,
  begins: vec3<bool>,
  ends: vec3<bool>,
}
fn straight(p: vec3<f32>) -> vec3<f32> {
  return vec3<f32>(p.xy, 1.0) / p.z;
}
// What of a line that begins too near to a lamp is where one may look at it.
fn cut_off(a: vec3<f32>, b: vec3<f32>) -> vec3<f32> {
  return straight(vec3<f32>(mix(a.xy, b.xy, (TOO_NEAR - a.z) / (b.z - a.z)), TOO_NEAR));
}
// A triangle, or, where a part of it is too near to a lamp, one of the two that the rest of it is made of.
fn patch_of(own: Drawn, kind: u32, t: u32, half: u32) -> Patch {
  var it: Patch;
  let v = corners_of(own, t);
  var p = array<vec3<f32>, 3>(spots[v.x], spots[v.y], spots[v.z]);
  if ((kind & 2u) == 0u) {
    it.a = p[0];
    it.b = p[1];
    it.c = p[2];
    it.start = p[0];
    let ab = p[1] - p[0];
    let ac = p[2] - p[0];
    it.slope = vec2<f32>(ab.z * ac.y - ac.z * ab.y, ac.z * ab.x - ab.z * ac.x) / (ab.x * ac.y - ab.y * ac.x);
  } else {
    // On a page of a lamp one divided by how far goes as straight as the plane does, which its corners tell better before each of them
    // is divided: some may lie beside the lamp or behind it.
    let out = cross(p[1] - p[0], p[2] - p[0]);
    let plane = out / dot(out, p[0]);
    it.start = vec3<f32>(0.0, 0.0, plane.z);
    it.slope = plane.xy;
    let near = vec3<bool>(p[0].z < TOO_NEAR, p[1].z < TOO_NEAR, p[2].z < TOO_NEAR);
    if (all(near)) {
      return it;
    }
    if (any(near)) {
      // The one that is alone on its side comes first.
      let one = select(vec3<bool>(!near.x, !near.y, !near.z), near, u32(near.x) + u32(near.y) + u32(near.z) == 1u);
      let k = select(select(2u, 1u, one.y), 0u, one.x);
      let first = p[k];
      let second = p[(k + 1u) % 3u];
      let third = p[(k + 2u) % 3u];
      if (first.z >= TOO_NEAR) {
        it.a = straight(first);
        it.b = cut_off(second, first);
        it.c = cut_off(third, first);
      } else if (half == 0u) {
        it.a = cut_off(first, second);
        it.b = straight(second);
        it.c = straight(third);
      } else {
        it.a = cut_off(first, second);
        it.b = straight(third);
        it.c = cut_off(first, third);
      }
    } else {
      it.a = straight(p[0]);
      it.b = straight(p[1]);
      it.c = straight(p[2]);
    }
  }
  let closed = (kind & 1u) != 0u;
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
  it.least = min(it.a.z, min(it.b.z, it.c.z));
  it.most = max(it.a.z, max(it.b.z, it.c.z));
  let x = vec3<f32>(it.a.x, it.b.x, it.c.x);
  let y = vec3<f32>(it.a.y, it.b.y, it.c.y);
  // Of an edge that lies along a row, which is the first or the last of the triangle, the rows that it has have told all there is.
  let along = x.yzx - x;
  let down = y.yzx - y;
  let level = abs(down) < vec3<f32>(1e-6);
  it.from_x = x - 0.5;
  it.from_y = y;
  it.step = select(along / select(down, vec3<f32>(1.0), level), vec3<f32>(0.0), level);
  it.begins = !level & (down < vec3<f32>(0.0));
  it.ends = !level & (down > vec3<f32>(0.0));
  return it;
}
// The part of a row that is in it.
fn span_of(it: Patch, row: i32) -> vec2<i32> {
  let x = it.from_x + it.step * (vec3<f32>(f32(row) + 0.5) - it.from_y);
  let first = select(vec3<f32>(-1e9), x, it.begins);
  let last = select(vec3<f32>(1e9), x, it.ends);
  return vec2<i32>(i32(max(f32(it.low.x), ceil(max(first.x, max(first.y, first.z)) - 1e-3))),
    i32(min(f32(it.high.x), floor(min(last.x, min(last.y, last.z)) + 1e-3))));
}
fn fill(it: Patch, kind: u32, page: u32, row: i32) {
  let span = span_of(it, row);
  let is_parted = (page >> 31u) != 0u;
  let first = select(page, ((page >> 13u) & 0x3ffffu) + 1u, is_parted) * TEXELS + u32(row) * WIDE;
  for (var x = span.x; x <= span.y; x++) {
    let h = clamp(it.start.z + dot(it.slope, vec2<f32>(f32(x), f32(row)) + 0.5 - it.start.xy), it.least, it.most);
    // Of numbers that are more than nothing, the larger one is the larger in its bits too.
    let told = select(height_of(h), bitcast<u32>(h), (kind & 2u) != 0u);
    if (is_parted) {
      atomicMax(&aside[first + u32(x)], told);
    } else {
      atomicMax(&atlas[first + u32(x)], told);
    }
  }
}
// The squares that a triangle can touch: a bit for each, eight to a row.
fn squares_of(it: Patch) -> vec2<u32> {
  let low = vec2<u32>(it.low) >> vec2<u32>(4u);
  let high = vec2<u32>(it.high) >> vec2<u32>(4u);
  let row = (2u << high.x) - (1u << low.x);
  var out = vec2<u32>(0u);
  for (var y = low.y; y <= high.y; y++) {
    if (y < 4u) {
      out.x |= row << (8u * y);
    } else {
      out.y |= row << (8u * (y - 4u));
    }
  }
  return out;
}

// Whether one corner of a triangle, and one alone, is too near to a lamp: what is left has four.
fn is_cut(own: Drawn, kind: u32, t: u32) -> bool {
  if ((kind & 2u) == 0u) {
    return false;
  }
  let v = corners_of(own, t);
  return u32(spots[v.x].z < TOO_NEAR) + u32(spots[v.y].z < TOO_NEAR) + u32(spots[v.z].z < TOO_NEAR) == 1u;
}

// Whether all corners of a triangle are past the same edge of a page of the sun: none of its texels is in it then.
fn is_beside(v: vec3<u32>) -> bool {
  let a = spots[v.x].xy;
  let b = spots[v.y].xy;
  let c = spots[v.z].xy;
  return any(max(a, max(b, c)) < vec2<f32>(0.0)) || any(min(a, min(b, c)) > vec2<f32>(128.0));
}

@compute @workgroup_size(64)
fn burn(@builtin(workgroup_id) group: vec3<u32>, @builtin(local_invocation_index) local: u32) {
  let index = group.y * 64u + group.x;
  let there = index < min(now.many, now.room);
  let cast_ = casts[now.first + select(0u, index, there)];
  let own = Drawn(cast_.low, cast_.how, cast_.at, cast_.corners, cast_.kind >> 2u, 0u, 0.0, 0.0, vec2<i32>(0), 0.0, 0u, 0u, 0u);
  if (there) {
    for (var v = local; v < vertices_of(own.how); v += 64u) {
      spots[v] = vec4<f32>(carried(own, v), 1.0) * cast_.front;
    }
  }
  workgroupBarrier();
  let is_parted = (cast_.page >> 31u) != 0u;
  var squares = vec2<u32>(0u);
  if (there) {
    for (var t = local; t < triangles_of(own.how); t += 64u) {
      // Most triangles of a cluster that lies on several pages are beside this one: nothing else is to be known of them.
      if ((cast_.kind & 2u) == 0u && is_beside(corners_of(own, t))) {
        continue;
      }
      for (var half = 0u; half < select(1u, 2u, is_cut(own, cast_.kind, t)); half++) {
        let it = patch_of(own, cast_.kind, t, half);
        if (!it.there) {
          continue;
        }
        if (is_parted) {
          squares |= squares_of(it);
        }
        // Those that have many rows are done by all together.
        if (it.high.y - it.low.y > 7) {
          large[atomicAdd(&many_large, 1u)] = vec2<u32>(t, half);
          continue;
        }
        for (var row = it.low.y; row <= it.high.y; row++) {
          fill(it, cast_.kind, cast_.page, row);
        }
      }
    }
  }
  if (any(squares != vec2<u32>(0u))) {
    atomicOr(&touched[0], squares.x);
    atomicOr(&touched[1], squares.y);
  }
  workgroupBarrier();
  if (is_parted && local < 2u) {
    let own_squares = atomicLoad(&touched[local]);
    if (own_squares != 0u) {
      atomicOr(&aside[4u * (cast_.page & 0x1fffu) + local], own_squares);
    }
  }
  let many = atomicLoad(&many_large);
  for (var k = 0u; k < many; k++) {
    let it = patch_of(own, cast_.kind, large[k].x, large[k].y);
    for (var row = it.low.y + i32(local); row <= it.high.y; row += 64) {
      fill(it, cast_.kind, cast_.page, row);
    }
  }
}
