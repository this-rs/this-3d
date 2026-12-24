// From what stands in the world to the clusters that stand in the light of a page that is to be drawn: as `cull.wgsl` does for the
// eye, for all levels of the sun and all faces of the lamps at once.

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
  // Told where there was no room for something: what is drawn lacks it, and is not to be kept.
  doubt: atomic<u32>,
  spare: u32,
  many: array<u32, 12>,
  wanted: array<u32, 1536>,
  stirred: array<u32, 1536>,
  fresh: array<u32, 1536>,
  held: array<u32, 49152>,
}
// A cluster in the light of a page: its geometry, and what takes a step of its grid to the texels of the page, and to how high it is;
// or, for a lamp, to those texels as often as it is far, and to how far. `kind` has 1 for what has an inside, and 2 for a lamp.
struct Cast {
  low: vec3<f32>,
  how: u32,
  corners: u32,
  places: u32,
  page: u32,
  kind: u32,
  front: mat3x4<f32>,
}
@group(1) @binding(0) var<storage, read_write> lists: array<vec2<u32>>;
@group(1) @binding(1) var<storage, read> now: Count;
@group(1) @binding(2) var<storage, read_write> next: Tally;
@group(1) @binding(3) var<storage, read_write> found: Tally;
@group(1) @binding(4) var<storage, read_write> book: Book;
@group(1) @binding(5) var<storage, read_write> casts: array<Cast>;
@group(1) @binding(6) var<storage, read> lamps: array<u32>;
fn lamp_word(at: u32) -> u32 {
  return lamps[at];
}

const NODES = 16u;
const CLUSTERS = 64u;
// Of the first number of a pair, the lower bits are the thing, and those above them who looks at it: a level of the sun, or a level of
// a face of a lamp.
const THING = 0x1ffffu;
const VIEWS = 17u;
const SUN = 0xffffffffu;
struct Viewer {
  lamp: u32,
  face: u32,
  level: u32,
}
fn viewer_of(k: u32) -> Viewer {
  if (k < LEVELS) {
    return Viewer(SUN, 0u, k);
  }
  let own = k - LEVELS;
  return Viewer(own / VIEWS_OF_LAMP, own / STEPS_OF_LAMP % 6u, own % STEPS_OF_LAMP);
}

// Which pages of a viewer a box is in the light of, and which of those in a word of a row are to be drawn.
fn span_for(viewer: Viewer, thing: u32, center: vec3<f32>, half: vec3<f32>) -> vec4<i32> {
  let rows = things[thing].now;
  if (viewer.lamp == SUN) {
    return reach(the_sun(), viewer.level, rows, center, half);
  }
  return reach_of_lamp(lamp_of(viewer.lamp), viewer.face, viewer.level, rows, center, half);
}
fn fresh_in(viewer: Viewer, span: vec4<i32>, row: i32, k: i32) -> u32 {
  if (viewer.lamp == SUN) {
    return book.fresh[viewer.level * BITS + u32(2 * row + k)] & within(span, k);
  }
  if (k > 0) {
    return 0u;
  }
  return lamps[block_of(viewer.lamp) + FRESH + lamp_row(viewer.face, viewer.level, u32(row))] & within(span, 0);
}
fn is_lit(viewer: Viewer, thing: u32, center: vec3<f32>, half: vec3<f32>) -> bool {
  let span = span_for(viewer, thing, center, half);
  for (var y = span.y; y <= span.w; y++) {
    if ((fresh_in(viewer, span, y, 0) | fresh_in(viewer, span, y, 1)) != 0u) {
      return true;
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
    atomicStore(&book.doubt, 1u);
  }
}

// How far places are off, as a distance in the surface itself: how anything is lit has nothing to do with its shadow.
fn off_by(step: f32, told: u32) -> f32 {
  let most = told & 0xffffu;
  return select(select(bitcast<f32>((most + 256000u) << 12u) * step, 1e30, most == 0xffffu), 0.0, most == 0u);
}
// Whether an error that is judged from a ball is more than a texel there.
fn shows(viewer: Viewer, thing: u32, at: u32, error: f32) -> bool {
  let scale = things[thing].scale;
  if (viewer.lamp == SUN) {
    return error * scale > texel_of(viewer.level);
  }
  let to = put(things[thing].now, triple(at)) - lamp_of(viewer.lamp).at;
  let far = max(length(to) - number(at + 3u) * scale, TOO_NEAR);
  return error * scale * texels_of_lamp(viewer.level) > 2.0 * far;
}

@compute @workgroup_size(64)
fn stand_cast(@builtin(global_invocation_id) id: vec3<u32>) {
  let level = id.y;
  if (id.x >= view.things || book.many[level] == 0u) {
    return;
  }
  let mesh = mesh_of(things[id.x].mesh);
  if (is_lit(viewer_of(level), id.x, mesh.center, mesh.half)) {
    go_on(vec2<u32>(id.x | (level << VIEWS), 0u));
  }
}
@compute @workgroup_size(64)
fn stand_lamps(@builtin(global_invocation_id) id: vec3<u32>) {
  if (id.x >= view.things || id.y >= lamp_count()) {
    return;
  }
  let mesh = mesh_of(things[id.x].mesh);
  let many = block_of(id.y) + MANY;
  for (var k = 0u; k < VIEWS_OF_LAMP; k++) {
    if (lamps[many + k] == 0u) {
      continue;
    }
    let own = LEVELS + VIEWS_OF_LAMP * id.y + k;
    if (is_lit(viewer_of(own), id.x, mesh.center, mesh.half)) {
      go_on(vec2<u32>(id.x | (own << VIEWS), 0u));
    }
  }
}

// As in `cull.wgsl`: a group goes down by itself, and leaves to others what is more than enough.
var<workgroup> left: array<vec2<u32>, 1360>;
var<workgroup> top: atomic<u32>;
var<workgroup> turn: vec2<u32>;
const ENOUGH = 64u;

fn look_into(item: vec2<u32>, child: u32, alone: bool) {
  let viewer = viewer_of(item.x >> VIEWS);
  let thing = item.x & THING;
  let mesh = mesh_of(things[thing].mesh);
  let at = mesh.nodes + (item.y * 8u + child) * 12u;
  // Where a cluster is chosen is said in one place only, further down: here a little more than that is let through.
  if (!shows(viewer, thing, at + 8u, off_by(mesh.step, words[at + 3u]) * 1.0001) || !is_lit(viewer, thing, triple(at), triple(at + 4u))) {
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
      atomicStore(&book.doubt, 1u);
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

// What takes a step of a surface's grid to where a viewer has it on its texels: x, y, and how high or how far.
fn front_for(viewer: Viewer, thing: u32, step: f32) -> mat3x4<f32> {
  let rows = things[thing].now;
  var x = turned(rows, vec3<f32>(step, 0.0, 0.0));
  var y = turned(rows, vec3<f32>(0.0, step, 0.0));
  var z = turned(rows, vec3<f32>(0.0, 0.0, step));
  var o = put(rows, vec3<f32>(0.0));
  if (viewer.lamp == SUN) {
    let sun = the_sun();
    let texel = vec3<f32>(texel_of(viewer.level), texel_of(viewer.level), 1.0);
    x = from_sun(sun, x) / texel;
    y = from_sun(sun, y) / texel;
    z = from_sun(sun, z) / texel;
    o = from_sun(sun, o) / texel;
  } else {
    // The middle of the face is as many texels from its corner as there are in half of it, for each metre that something is far.
    let half = 0.5 * texels_of_lamp(viewer.level);
    let wide = vec3<f32>(half, half, 1.0);
    let way = vec3<f32>(half, half, 0.0);
    x = on_face(viewer.face, x);
    x = x * wide + x.z * way;
    y = on_face(viewer.face, y);
    y = y * wide + y.z * way;
    z = on_face(viewer.face, z);
    z = z * wide + z.z * way;
    o = on_face(viewer.face, o - lamp_of(viewer.lamp).at);
    o = o * wide + o.z * way;
  }
  return mat3x4<f32>(vec4<f32>(x.x, y.x, z.x, o.x), vec4<f32>(x.y, y.y, z.y, o.y), vec4<f32>(x.z, y.z, z.z, o.z));
}

@compute @workgroup_size(64)
fn choose_cast(@builtin(global_invocation_id) id: vec3<u32>) {
  if (id.x >= min(now.many, now.room)) {
    return;
  }
  let item = lists[now.first + id.x];
  let viewer = viewer_of(item.x >> VIEWS);
  let thing = item.x & THING;
  let mesh = mesh_of(things[thing].mesh);
  let at = mesh.clusters + 16u * item.y;
  let leaf = mesh.nodes + words[at + 15u];
  if (shows(viewer, thing, at + 8u, off_by(mesh.step, words[at + 3u])) || !shows(viewer, thing, leaf + 8u, off_by(mesh.step, words[leaf + 3u]))) {
    return;
  }
  let rows = things[thing].now;
  let closed = words[words[things[thing].mesh] + 23u];
  let cone = unpack4x8snorm(words[at + 13u]);
  // Of what has an inside, the side that the light does not see is behind the one that it does.
  if (closed == 1u && cone.w < 1.0) {
    let axis = normalize(turned(rows, cone.xyz));
    if (viewer.lamp == SUN) {
      if (dot(-the_sun().toward, axis) >= cone.w) {
        return;
      }
    } else {
      let to = put(rows, triple(at)) - lamp_of(viewer.lamp).at;
      if (dot(to, axis) >= cone.w * length(to) + length(triple(at + 4u)) * things[thing].scale) {
        return;
      }
    }
  }
  let span = span_for(viewer, thing, triple(at), triple(at + 4u));
  let own = opened(mesh, thing, item.y);
  let front = front_for(viewer, thing, mesh.step);
  let kind = closed + select(2u, 0u, viewer.lamp == SUN);
  for (var row = span.y; row <= span.w; row++) {
    for (var k = 0; k < 2; k++) {
      var bits = fresh_in(viewer, span, row, k);
      while (bits != 0u) {
        let x = countTrailingZeros(bits);
        bits &= bits - 1u;
        let page = vec2<i32>(32 * k + i32(x), row);
        let to = atomicAdd(&next.many, 1u);
        if (to >= next.room) {
          atomicStore(&book.doubt, 1u);
          continue;
        }
        // The first texel of the page is the first of all: for a lamp that is as much more as something is far.
        var there = 0u;
        var moved = front;
        if (viewer.lamp == SUN) {
          there = book.held[entry_of(viewer.level, vec2<u32>(page))];
          let begin = f32(RIM) - vec2<f32>((corner_page(the_sun(), viewer.level) + page) * i32(OWN));
          moved[0].w += begin.x;
          moved[1].w += begin.y;
        } else {
          there = lamps[block_of(viewer.lamp) + HELD + lamp_row(viewer.face, viewer.level, u32(row)) * 32u + x];
          let begin = f32(RIM) - vec2<f32>(page * i32(OWN));
          moved[0] += begin.x * front[2];
          moved[1] += begin.y * front[2];
        }
        casts[next.first + to] = Cast(own.low, own.how, own.corners, own.places, there - 1u, kind, moved);
        if (to % CLUSTERS == 0u) {
          atomicAdd(&next.y, 1u);
        }
      }
    }
  }
}
