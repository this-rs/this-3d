// From what stands in the world to the clusters that stand in the light of a page that is to be drawn: as `cull.wgsl` does for the
// eye, for all levels of the sun at once.

struct Count {
  groups: vec3<u32>,
  many: u32,
  first: u32,
  room: u32,
  late: u32,
  last: u32,
}
struct Tally {
  x: atomic<u32>,
  y: atomic<u32>,
  z: u32,
  many: atomic<u32>,
  first: u32,
  room: u32,
  late: u32,
  spare: u32,
}
struct Book {
  sun: vec4<f32>,
  anew: u32,
  coarser: u32,
  free: u32,
  idle: u32,
  used: u32,
  taken: u32,
  spare: vec2<u32>,
  many: array<u32, 12>,
  wanted: array<u32, 1536>,
  stirred: array<u32, 1536>,
  fresh: array<u32, 1536>,
  held: array<u32, 49152>,
}
// A cluster in the light of a page: its geometry, and what takes a step of its grid to the texels of the page, and to how high it is.
struct Cast {
  low: vec3<f32>,
  how: u32,
  corners: u32,
  places: u32,
  page: u32,
  closed: u32,
  front: mat3x4<f32>,
}
@group(1) @binding(0) var<storage, read_write> lists: array<vec2<u32>>;
@group(1) @binding(1) var<storage, read> now: Count;
@group(1) @binding(2) var<storage, read_write> next: Tally;
@group(1) @binding(3) var<storage, read_write> found: Tally;
@group(1) @binding(4) var<storage, read> book: Book;
@group(1) @binding(5) var<storage, read_write> casts: array<Cast>;
// Told where there was no room for something: what is drawn lacks it, and is not to be kept.
@group(1) @binding(6) var<storage, read_write> doubt: atomic<u32>;

const NODES = 16u;
const CLUSTERS = 64u;
// Of the first number of a pair, the lower bits are the thing, and those above them the level.
const THING = 0x0fffffffu;

fn is_lit(level: u32, span: vec4<i32>) -> bool {
  for (var y = span.y; y <= span.w; y++) {
    for (var k = 0; k < 2; k++) {
      if ((book.fresh[level * BITS + u32(2 * y + k)] & within(span, k)) != 0u) {
        return true;
      }
    }
  }
  return false;
}

fn go_on(item: vec2<u32>) {
  let at = atomicAdd(&next.many, 1u);
  if (at < next.room) {
    lists[next.first + at] = item;
    if (at % NODES == 0u) {
      atomicAdd(&next.x, 1u);
    }
  } else {
    atomicStore(&doubt, 1u);
  }
}

// How far places are off, in texels of a level: how anything is lit has nothing to do with its shadow.
fn off_by(step: f32, told: u32) -> f32 {
  let most = told & 0xffffu;
  return select(select(bitcast<f32>((most + 256000u) << 12u) * step, 1e30, most == 0xffffu), 0.0, most == 0u);
}

@compute @workgroup_size(64)
fn stand_cast(@builtin(global_invocation_id) id: vec3<u32>) {
  let level = id.y;
  if (id.x >= view.things || book.many[level] == 0u) {
    return;
  }
  let mesh = mesh_of(things[id.x].mesh);
  if (is_lit(level, reach(the_sun(), level, things[id.x].now, mesh.center, mesh.half))) {
    go_on(vec2<u32>(id.x | (level << 28u), 0u));
  }
}

// As in `cull.wgsl`: a group goes down by itself, and leaves to others what is more than enough.
var<workgroup> left: array<vec2<u32>, 1360>;
var<workgroup> top: atomic<u32>;
var<workgroup> turn: vec2<u32>;
const ENOUGH = 64u;

fn look_into(item: vec2<u32>, child: u32, alone: bool) {
  let level = item.x >> 28u;
  let thing = item.x & THING;
  let mesh = mesh_of(things[thing].mesh);
  let at = mesh.nodes + (item.y * 8u + child) * 12u;
  if (off_by(mesh.step, words[at + 3u]) * things[thing].scale <= texel_of(level)) {
    return;
  }
  if (!is_lit(level, reach(the_sun(), level, things[thing].now, triple(at), triple(at + 4u)))) {
    return;
  }
  let what = words[at + 7u];
  if ((what >> 31u) == 0u) {
    if (alone) {
      left[atomicAdd(&top, 1u)] = vec2<u32>(item.x, what);
    } else {
      go_on(vec2<u32>(item.x, what));
    }
    return;
  }
  let first = what & 0x7ffffffu;
  let many = ((what >> 27u) & 15u) + 1u;
  let to = atomicAdd(&found.many, many);
  for (var k = 0u; k < many; k++) {
    if (to + k < found.room) {
      lists[found.first + to + k] = vec2<u32>(item.x, first + k);
      if ((to + k) % CLUSTERS == 0u) {
        atomicAdd(&found.x, 1u);
      }
    } else {
      atomicStore(&doubt, 1u);
    }
  }
}
@compute @workgroup_size(128)
fn descend_cast(@builtin(workgroup_id) group: vec3<u32>, @builtin(local_invocation_index) local: u32) {
  let index = group.x * NODES + local;
  if (local < NODES && index < min(now.many, now.room)) {
    left[local] = lists[now.first + index];
    atomicAdd(&top, 1u);
  }
  loop {
    workgroupBarrier();
    if (local == 0u) {
      let held = atomicLoad(&top);
      let many = min(held, NODES);
      turn = vec2<u32>(held - many, many);
      atomicStore(&top, held - many);
    }
    let own = workgroupUniformLoad(&turn);
    if (own.y == 0u) {
      break;
    }
    let there = local / 8u < own.y;
    var item = vec2<u32>(0u);
    if (there) {
      item = left[own.x + local / 8u];
    }
    workgroupBarrier();
    if (there) {
      look_into(item, local % 8u, now.last == 1u || own.x < ENOUGH);
    }
  }
}

@compute @workgroup_size(64)
fn choose_cast(@builtin(global_invocation_id) id: vec3<u32>) {
  if (id.x >= min(now.many, now.room)) {
    return;
  }
  let item = lists[now.first + id.x];
  let level = item.x >> 28u;
  let thing = item.x & THING;
  let mesh = mesh_of(things[thing].mesh);
  let at = mesh.clusters + 16u * item.y;
  let leaf = mesh.nodes + words[at + 15u];
  let texel = texel_of(level);
  let scale = things[thing].scale;
  if (off_by(mesh.step, words[at + 3u]) * scale > texel || off_by(mesh.step, words[leaf + 3u]) * scale <= texel) {
    return;
  }
  let sun = the_sun();
  let rows = things[thing].now;
  let closed = words[words[things[thing].mesh] + 23u];
  let cone = unpack4x8snorm(words[at + 13u]);
  // Of what has an inside, the side that the sun does not see is behind the one that it does.
  if (closed == 1u && cone.w < 1.0 && dot(-sun.toward, normalize(turned(rows, cone.xyz))) >= cone.w) {
    return;
  }
  let span = reach(sun, level, rows, triple(at), triple(at + 4u));
  let own = opened(mesh, thing, item.y);
  let x = from_sun(sun, turned(rows, vec3<f32>(mesh.step, 0.0, 0.0))) / vec3<f32>(texel, texel, 1.0);
  let y = from_sun(sun, turned(rows, vec3<f32>(0.0, mesh.step, 0.0))) / vec3<f32>(texel, texel, 1.0);
  let z = from_sun(sun, turned(rows, vec3<f32>(0.0, 0.0, mesh.step))) / vec3<f32>(texel, texel, 1.0);
  let o = from_sun(sun, put(rows, vec3<f32>(0.0)));
  let corner = corner_page(sun, level);
  for (var row = span.y; row <= span.w; row++) {
    for (var k = 0; k < 2; k++) {
      var bits = book.fresh[level * BITS + u32(2 * row + k)] & within(span, k);
      while (bits != 0u) {
        let page = vec2<i32>(32 * k + i32(countTrailingZeros(bits)), row);
        bits &= bits - 1u;
        let to = atomicAdd(&next.many, 1u);
        if (to < next.room) {
          let begin = (o.xy - vec2<f32>((corner + page) * i32(OWN)) * texel) / texel + f32(RIM);
          let front = mat3x4<f32>(vec4<f32>(x.x, y.x, z.x, begin.x), vec4<f32>(x.y, y.y, z.y, begin.y), vec4<f32>(x.z, y.z, z.z, o.z));
          let there = book.held[entry_of(level, vec2<u32>(page))] - 1u;
          casts[next.first + to] = Cast(own.low, own.how, own.corners, own.places, there, closed, front);
          if (to % CLUSTERS == 0u) {
            atomicAdd(&next.y, 1u);
          }
        } else {
          atomicStore(&doubt, 1u);
        }
      }
    }
  }
}
