// From what stands in the world to the triangles that are drawn. The tree of each surface is gone down where its error could be seen;
// what the frame before hid is put off, and looked at again behind what was drawn meanwhile.

// How many there are of something, where they are in the lists, and how many there is room for. It begins as a dispatch does.
struct Count {
  groups: vec3<u32>,
  many: u32,
  first: u32,
  room: u32,
  late: u32,
  // Whether nobody comes after those that look at these.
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
// Pairs of a thing and a node of its surface, or a cluster of it.
@group(1) @binding(0) var<storage, read_write> lists: array<vec2<u32>>;
@group(1) @binding(1) var<storage, read> now: Count;
@group(1) @binding(2) var<storage, read_write> next: Tally;
@group(1) @binding(3) var<storage, read_write> found: Tally;
@group(1) @binding(4) var<storage, read_write> later: Tally;
// How far one sees through each box of two pixels, of four, and so on.
@group(1) @binding(5) var<storage, read> pyramid: array<f32>;
// Of each thing, what takes a step of its surface's grid to x, y and w of the screen; and the clusters that are drawn.
@group(1) @binding(6) var<storage, read_write> fronts: array<mat3x4<f32>>;
@group(1) @binding(7) var<storage, read_write> drawn: array<Drawn>;

const IN = 0u;
const OUT = 1u;
const HIDDEN = 2u;

// Where a box is on the screen: in it, out of it, or hidden behind what the pyramid says.
fn look(clip: mat4x4<f32>, rows: mat3x4<f32>, center: vec3<f32>, half: vec3<f32>, behind: bool) -> u32 {
  let middle = clip * vec4<f32>(put(rows, center), 1.0);
  let x = clip * vec4<f32>(turned(rows, vec3<f32>(half.x, 0.0, 0.0)), 0.0);
  let y = clip * vec4<f32>(turned(rows, vec3<f32>(0.0, half.y, 0.0)), 0.0);
  let z = clip * vec4<f32>(turned(rows, vec3<f32>(0.0, 0.0, half.z)), 0.0);
  var low = vec2<f32>(1e30);
  var high = vec2<f32>(-1e30);
  var nearest = 1e30;
  var beyond = vec4<u32>(0u);
  var close = 0u;
  for (var k = 0u; k < 8u; k++) {
    let p = middle + select(-x, x, (k & 1u) != 0u) + select(-y, y, (k & 2u) != 0u) + select(-z, z, (k & 4u) != 0u);
    beyond += vec4<u32>(vec4<f32>(-p.w, -p.w, p.x, p.y) > vec4<f32>(p.x, p.y, p.w, p.w));
    if (p.w < view.near) {
      close++;
    } else {
      low = min(low, p.xy / p.w);
      high = max(high, p.xy / p.w);
      nearest = min(nearest, p.w);
    }
  }
  if (any(beyond == vec4<u32>(8u)) || close == 8u) {
    return OUT;
  }
  if (!behind || close > 0u) {
    return IN;
  }
  // The pixels that it can touch, and the level where they are two boxes by two at the most.
  let size = vec2<f32>(view.size);
  let a = vec2<u32>(clamp((vec2<f32>(low.x, -high.y) * 0.5 + 0.5) * size, vec2<f32>(0.0), size - 1.0));
  let b = vec2<u32>(clamp((vec2<f32>(high.x, -low.y) * 0.5 + 0.5) * size, vec2<f32>(0.0), size - 1.0));
  let span = max(b.x - a.x, b.y - a.y);
  let level = clamp(32u - countLeadingZeros(span), 1u, 10u);
  var start = 0u;
  var wide = (view.size + 1u) / 2u;
  for (var k = 1u; k < level; k++) {
    start += wide.x * wide.y;
    wide = (wide + 1u) / 2u;
  }
  let lower = a >> vec2<u32>(level);
  let upper = b >> vec2<u32>(level);
  var far = 1e30;
  for (var v = lower.y; v <= upper.y; v++) {
    for (var u = lower.x; u <= upper.x; u++) {
      far = min(far, pyramid[start + v * wide.x + u]);
    }
  }
  return select(IN, HIDDEN, view.near < far * nearest);
}

// What is seen of a box: behind what this frame has drawn, or, as long as it has drawn nothing, where the frame before had it.
fn watch(thing: u32, center: vec3<f32>, half: vec3<f32>) -> u32 {
  let seen = look(view.clip, things[thing].now, center, half, later.late == 1u);
  if (seen != IN || later.late == 1u || (view.flags & FAST) == 0u) {
    return seen;
  }
  return select(IN, HIDDEN, look(view.before, things[thing].before, center, half, true) == HIDDEN);
}

fn put_off(item: vec2<u32>, each: u32) {
  if (later.late == 1u) {
    return;
  }
  let at = atomicAdd(&later.many, 1u);
  if (at < later.room) {
    lists[later.first + at] = item;
    if (at % each == 0u) {
      atomicAdd(&later.x, 1u);
    }
  }
}
fn go_on(item: vec2<u32>) {
  let at = atomicAdd(&next.many, 1u);
  if (at < next.room) {
    lists[next.first + at] = item;
    if (at % NODES == 0u) {
      atomicAdd(&next.x, 1u);
    }
  }
}

// How many nodes, and how many clusters, a group looks at.
const NODES = 16u;
const CLUSTERS = 64u;

@compute @workgroup_size(64)
fn stand(@builtin(global_invocation_id) id: vec3<u32>) {
  if (id.x >= view.things) {
    return;
  }
  let mesh = mesh_of(things[id.x].mesh);
  let seen = watch(id.x, mesh.center, mesh.half);
  if (seen == OUT) {
    return;
  }
  let rows = things[id.x].now;
  let x = view.clip * vec4<f32>(turned(rows, vec3<f32>(mesh.step, 0.0, 0.0)), 0.0);
  let y = view.clip * vec4<f32>(turned(rows, vec3<f32>(0.0, mesh.step, 0.0)), 0.0);
  let z = view.clip * vec4<f32>(turned(rows, vec3<f32>(0.0, 0.0, mesh.step)), 0.0);
  let o = view.clip * vec4<f32>(put(rows, vec3<f32>(0.0)), 1.0);
  fronts[id.x] = mat3x4<f32>(vec4<f32>(x.x, y.x, z.x, o.x), vec4<f32>(x.y, y.y, z.y, o.y), vec4<f32>(x.w, y.w, z.w, o.w));
  if (seen == IN) {
    go_on(vec2<u32>(id.x, 0u));
  } else if (seen == HIDDEN) {
    put_off(vec2<u32>(id.x, 0u), NODES);
  }
}

// How far something is from the source, as a distance: its places, and its light if that is looked at.
fn error_of(step: f32, told: u32) -> f32 {
  let most = select(max(told & 0xffffu, told >> 16u), told & 0xffffu, (view.flags & BARE) != 0u);
  return select(select(bitcast<f32>((most + 256000u) << 12u) * step, 1e30, most == 0xffffu), 0.0, most == 0u);
}

// Whether an error that is judged from a ball shows from here: whether it is more than a pixel.
fn shows(thing: u32, at: u32, error: f32) -> bool {
  let scale = things[thing].scale;
  let center = put(things[thing].now, triple(at));
  let far = max(distance(center, view.eye) - number(at + 3u) * scale, view.near);
  return error * scale * view.focal > far;
}

// What a group has still to look at. It goes down by itself, sixteen nodes at a time and those that it found last first: each of
// twelve steps leaves no more than seven children of each behind.
var<workgroup> left: array<vec2<u32>, 1360>;
var<workgroup> top: atomic<u32>;
var<workgroup> turn: vec2<u32>;
// What it finds when it has more than this already is for others, as long as somebody comes after it.
const ENOUGH = 64u;

// Each node has eight children: more nodes, or clusters.
fn look_into(item: vec2<u32>, child: u32, alone: bool) {
  let mesh = mesh_of(things[item.x].mesh);
  let at = mesh.nodes + (item.y * 8u + child) * 12u;
  // Where a cluster is chosen is said in one place only, further down: here a little more than that is let through.
  if (!shows(item.x, at + 8u, error_of(mesh.step, words[at + 3u]) * 1.0001)) {
    return;
  }
  let what = words[at + 7u];
  let seen = watch(item.x, triple(at), triple(at + 4u));
  if (seen == OUT) {
    return;
  }
  if ((what >> 31u) == 0u) {
    if (seen == HIDDEN) {
      put_off(vec2<u32>(item.x, what), NODES);
    } else if (alone) {
      left[atomicAdd(&top, 1u)] = vec2<u32>(item.x, what);
    } else {
      go_on(vec2<u32>(item.x, what));
    }
    return;
  }
  // A leaf that is hidden is looked at again cluster by cluster, for each is smaller than all.
  let first = what & 0x7ffffffu;
  let many = ((what >> 27u) & 15u) + 1u;
  let to = atomicAdd(&found.many, many);
  for (var k = 0u; k < many; k++) {
    if (to + k < found.room) {
      lists[found.first + to + k] = vec2<u32>(item.x, first + k);
      if ((to + k) % CLUSTERS == 0u) {
        atomicAdd(&found.x, 1u);
      }
    }
  }
}
@compute @workgroup_size(128)
fn descend(@builtin(workgroup_id) group: vec3<u32>, @builtin(local_invocation_index) local: u32) {
  let index = group.x * NODES + local;
  if (local < NODES && index < min(now.many, now.room)) {
    left[local] = lists[now.first + index];
    atomicAdd(&top, 1u);
  }
  // More turns than any tree takes, so that it ends whatever a file says.
  for (var k = 0u; k < 65536u; k++) {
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
    // Everybody has read theirs before anybody writes over them.
    workgroupBarrier();
    if (there) {
      look_into(item, local % 8u, now.last == 1u || own.x < ENOUGH);
    }
  }
}

// A cluster is drawn where its own error does not show, and that of what would take its place does.
@compute @workgroup_size(64)
fn choose(@builtin(global_invocation_id) id: vec3<u32>) {
  if (id.x >= min(now.many, now.room)) {
    return;
  }
  let item = lists[now.first + id.x];
  let mesh = mesh_of(things[item.x].mesh);
  let at = mesh.clusters + 16u * item.y;
  // Both are asked in the same words, for what is asked of one is what is asked of others that take its place.
  let leaf = mesh.nodes + words[at + 15u];
  var told = vec2<u32>(at + 8u, leaf + 8u);
  var error = vec2<f32>(error_of(mesh.step, words[at + 3u]), error_of(mesh.step, words[leaf + 3u]));
  var show = vec2<bool>(false);
  for (var k = 0u; k < 2u; k++) {
    show[k] = shows(item.x, told[k], error[k]);
  }
  if (show.x || !show.y) {
    return;
  }
  let center = triple(at);
  let half = triple(at + 4u);
  let cone = unpack4x8snorm(words[at + 13u]);
  if (cone.w < 1.0) {
    // From here, none of its triangles shows its face.
    let rows = things[item.x].now;
    let to = put(rows, center) - view.eye;
    let radius = length(half) * things[item.x].scale;
    let axis = normalize(turned(rows, cone.xyz));
    if (dot(to, axis) >= cone.w * length(to) + radius) {
      return;
    }
  }
  let seen = watch(item.x, center, half);
  if (seen == IN) {
    let to = atomicAdd(&next.many, 1u);
    if (to < next.room) {
      drawn[next.first + to] = opened(mesh, item.x, item.y);
      if (to % CLUSTERS == 0u) {
        atomicAdd(&next.y, 1u);
      }
    }
  } else if (seen == HIDDEN) {
    put_off(item, CLUSTERS);
  }
}
