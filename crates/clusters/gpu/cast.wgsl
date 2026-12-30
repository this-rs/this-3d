// From what stands in the world to the clusters that stand in the light of a page that is to be drawn: as `cull.wgsl` does for the
// eye, for all levels of the sun and all faces of the lamps at once.

struct Book {
  sun: vec4<f32>,
  anew: u32,
  coarser: f32,
  lamps_coarser: f32,
  by_sun: u32,
  free: u32,
  idle: u32,
  used: u32,
  taken: u32,
  young: u32,
  since: u32,
  // Told where there was no room for something: what is drawn lacks it, and is not to be kept.
  doubt: atomic<u32>,
  most: u32,
  many: array<u32, 12>,
  wanted: array<u32, 1536>,
  stirred: array<u32, 1536>,
  fresh: array<u32, 1536>,
  held: array<u32, 49152>,
  asked: array<u32, 1536>,
  busy: array<u32, 1536>,
  over: array<u32, 1536>,
  parted: array<u32, 1536>,
  many_parted: array<u32, 12>,
  rest: array<u32, 131072>,
}
// A cluster in the light of a page: its geometry, and what takes a step of its grid to the texels of the page, and to how high it is;
// or, for a lamp, to those texels as often as it is far, and to how far. `page` is the one that it is drawn on, or, with the highest bit, the one
// that it is laid over, and above its lower thirteen bits the one that what moves is drawn on for that. `kind` has 1 for what has an inside, 2
// for a lamp, and above that which thing it is of.
struct Cast {
  low: vec3<f32>,
  how: u32,
  at: u32,
  corners: u32,
  page: u32,
  kind: u32,
  front: mat3x4<f32>,
}
@group(1) @binding(4) var<storage, read_write> book: Book;
@group(1) @binding(5) var<storage, read_write> casts: array<Cast>;
@group(1) @binding(6) var<storage, read> lamps: array<u32>;
fn lamp_word(at: u32) -> u32 {
  return lamps[at];
}
fn lamp_four(at: u32) -> vec4<u32> {
  return vec4<u32>(lamp_word(at), lamp_word(at + 1u), lamp_word(at + 2u), lamp_word(at + 3u));
}

// Of the first number of a pair, the lower bits are the thing, and those above them who looks at it: a level of the sun, or a level of
// a face of a lamp.
const THING = 0x1ffffu;
const VIEWS = 17u;
const SUN = 0xffffffffu;
// That what is drawn lies on a page that is laid over another one.
const PARTED_ONE = 0x80000000u;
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
// What moves is drawn on the pages that are for that, and what stands on those that are drawn anew.
fn moves(thing: u32) -> bool {
  return book.rest[thing] << 1u != 0u;
}
fn fresh_in(viewer: Viewer, thing: u32, span: vec4<i32>, row: i32, k: i32) -> u32 {
  if (viewer.lamp == SUN) {
    let word = viewer.level * BITS + u32(2 * row + k);
    return select(book.fresh[word], book.parted[word], moves(thing)) & within(span, k);
  }
  if (k > 0) {
    return 0u;
  }
  return lamps[block_of(viewer.lamp) + select(FRESH, PARTED, moves(thing)) + lamp_row(viewer.face, viewer.level, u32(row))] & within(span, 0);
}
fn is_lit(viewer: Viewer, thing: u32, center: vec3<f32>, half: vec3<f32>) -> bool {
  let span = span_for(viewer, thing, center, half);
  for (var y = span.y; y <= span.w; y++) {
    if ((fresh_in(viewer, thing, span, y, 0) | fresh_in(viewer, thing, span, y, 1)) != 0u) {
      return true;
    }
  }
  return false;
}

fn lacking() {
  atomicStore(&book.doubt, 1u);
}

// How far places are off, as a distance in the surface itself: how anything is lit has nothing to do with its shadow.
// Whether an error that is judged from a ball is more than a texel there.
fn shows(viewer: Viewer, thing: u32, at: u32, error: f32) -> bool {
  let scale = things[thing].scale;
  if (viewer.lamp == SUN) {
    // Exact-sun pages admit no positive geometric LOD error.
    return error * scale > select(texel_of(viewer.level), 0.0, exact_sun());
  }
  let ball = ball_of(thing, at);
  let far = max(distance(ball.xyz, lamp_of(viewer.lamp).at) - ball.w, TOO_NEAR);
  return error * scale * texels_of_lamp(viewer.level) > 2.0 * far;
}

@compute @workgroup_size(64)
fn stand_cast(@builtin(global_invocation_id) id: vec3<u32>) {
  let level = id.y;
  if (id.x >= view.things || select(book.many[level], book.many_parted[level], moves(id.x)) == 0u) {
    return;
  }
  let mesh = mesh_of(things[id.x].mesh);
  let own = box_of(id.x, mesh, false);
  if (is_lit(viewer_of(level), id.x, own.center, own.half)) {
    go_on(vec2<u32>(id.x | (level << VIEWS), 0u));
  }
}
@compute @workgroup_size(64)
fn stand_lamps(@builtin(global_invocation_id) id: vec3<u32>) {
  if (id.x >= view.things || id.y >= lamp_count()) {
    return;
  }
  let many = block_of(id.y) + select(MANY, MANY_PARTED, moves(id.x));
  if (lamps[many + VIEWS_OF_LAMP] == 0u) {
    return;
  }
  let mesh = mesh_of(things[id.x].mesh);
  let box_ = box_of(id.x, mesh, false);
  for (var k = 0u; k < VIEWS_OF_LAMP; k++) {
    if (lamps[many + k] == 0u) {
      continue;
    }
    let own = LEVELS + VIEWS_OF_LAMP * id.y + k;
    if (is_lit(viewer_of(own), id.x, box_.center, box_.half)) {
      go_on(vec2<u32>(id.x | (own << VIEWS), 0u));
    }
  }
}

fn look_into(item: vec2<u32>, child: u32, alone: bool) {
  let viewer = viewer_of(item.x >> VIEWS);
  let thing = item.x & THING;
  let mesh = mesh_of(things[thing].mesh);
  let at = mesh.nodes + (item.y * 8u + child) * 12u;
  // Where a cluster is chosen is said in one place only, further down: here a little more than that is let through.
  if (!shows(viewer, thing, at + 8u, off_by(mesh.step, word(at + 3u)) * 1.0001)) {
    return;
  }
  // Where a part of what bends is, only its clusters say.
  if (things[thing].bones == 0u && !is_lit(viewer, thing, triple(at), triple(at + 4u))) {
    return;
  }
  let what = word(at + 7u);
  if ((what >> 31u) == 1u) {
    take_all(item.x, what);
  } else {
    go_down(vec2<u32>(item.x, what), alone);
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

// The pages of a level of the sun that a cluster that bends is in the light of. What each bone carries is a box, turned as the bone
// is and as the thing stands: it is laid straight across the light. A box along the axes of the surface around all of them, and then
// one across the light around that one, would take in pages that nothing of the cluster is near.
fn reach_of_bent(sun: Sun, level: u32, it: Drawn, mesh: Mesh, at: u32) -> vec4<i32> {
  let rows = things[it.thing].now;
  let base = bones_of(it);
  // The two ways across the light, along the axes of the surface.
  let x = turned(rows, vec3<f32>(1.0, 0.0, 0.0));
  let y = turned(rows, vec3<f32>(0.0, 1.0, 0.0));
  let z = turned(rows, vec3<f32>(0.0, 0.0, 1.0));
  let right = vec3<f32>(dot(sun.right, x), dot(sun.right, y), dot(sun.right, z));
  let up = vec3<f32>(dot(sun.up, x), dot(sun.up, y), dot(sun.up, z));
  let first = skins_of(it) + 4u * vertices_of(it.how);
  var low = vec2<f32>(1e30);
  var high = vec2<f32>(-1e30);
  for (var k = 0u; k < (word(at + 18u) & 0xffffu); k++) {
    let own = line(first + 8u * k);
    let half = triple(first + 8u * k + 4u);
    let bent = bone(base + 1u + own.w, false);
    let center = vec4<f32>(bitcast<vec3<f32>>(own.xyz), mesh.step) * bent;
    let middle = vec2<f32>(dot(right, center), dot(up, center));
    let wide = vec2<f32>(dot(abs(right.x * bent[0].xyz + right.y * bent[1].xyz + right.z * bent[2].xyz), half),
      dot(abs(up.x * bent[0].xyz + up.y * bent[1].xyz + up.z * bent[2].xyz), half));
    low = min(low, middle - wide);
    high = max(high, middle + wide);
  }
  // Next to nothing, as around the boxes of what bends elsewhere, and what a page tells of its neighbours.
  let slack = 0.01 * mesh.step * vec2<f32>(dot(abs(right), vec3<f32>(1.0)), dot(abs(up), vec3<f32>(1.0))) + texel_of(level) * f32(RIM);
  let origin = from_sun(sun, put(rows, vec3<f32>(0.0))).xy;
  return pages_within(sun, level, origin + low - slack, origin + high + slack);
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
  let at = cluster_at(mesh, item.y);
  let leaf = mesh.nodes + word(at + 15u);
  if (shows(viewer, thing, at + 8u, off_by(mesh.step, word(at + 3u))) || !shows(viewer, thing, leaf + 8u, off_by(mesh.step, word(leaf + 3u)))) {
    return;
  }
  let rows = things[thing].now;
  let cone = unpack4x8snorm(word(at + 13u));
  // Of what has an inside, the side that the light does not see is behind the one that it does.
  if (mesh.closed && cone.w < 1.0) {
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
  let own = opened(mesh, thing, item.y);
  var span: vec4<i32>;
  if (viewer.lamp == SUN && bones_of(own) != 0u) {
    span = reach_of_bent(the_sun(), viewer.level, own, mesh, at);
  } else {
    let box_ = box_of_cluster(own, mesh, at, false);
    span = span_for(viewer, thing, box_.center, box_.half);
  }
  let front = front_for(viewer, thing, mesh.step);
  let kind = select(0u, 1u, mesh.closed) + select(2u, 0u, viewer.lamp == SUN) + (thing << 2u);
  for (var row = span.y; row <= span.w; row++) {
    for (var k = 0; k < 2; k++) {
      var bits = fresh_in(viewer, thing, span, row, k);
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
        let own_page = (there & 0xffffu) - 1u;
        let on = select(own_page, PARTED_ONE | (((there >> 16u) - 1u) << 13u) | own_page, moves(thing));
        casts[next.first + to] = Cast(own.low, own.how, own.at, own.corners, on, kind, moved);
        if (to % CLUSTERS == 0u) {
          atomicAdd(&next.y, 1u);
        }
      }
    }
  }
}
