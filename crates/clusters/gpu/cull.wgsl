// From what stands in the world to the triangles that are drawn. The tree of each surface is gone down where its error could be seen;
// what the frame before hid is put off, and looked at again behind what was drawn meanwhile.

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
  // The pixels that it can touch, and the level where they are nine boxes by nine at the most: with fewer, what is looked at around it is so much
  // more than itself that hardly anything is ever found hidden behind something that is not far in front of it.
  let size = vec2<f32>(view.size);
  let a = vec2<u32>(clamp((vec2<f32>(low.x, -high.y) * 0.5 + 0.5) * size, vec2<f32>(0.0), size - 1.0));
  let b = vec2<u32>(clamp((vec2<f32>(high.x, -low.y) * 0.5 + 0.5) * size, vec2<f32>(0.0), size - 1.0));
  let span = max(b.x - a.x, b.y - a.y);
  let level = clamp(32u - countLeadingZeros(span), 4u, 13u) - 3u;
  var start = 0u;
  var wide = (view.size + 1u) / 2u;
  for (var k = 1u; k < level; k++) {
    start += wide.x * wide.y;
    wide = (wide + 1u) / 2u;
  }
  let lower = a >> vec2<u32>(level);
  let upper = b >> vec2<u32>(level);
  for (var v = lower.y; v <= upper.y; v++) {
    for (var u = lower.x; u <= upper.x; u++) {
      if (!(view.near < pyramid[start + v * wide.x + u] * nearest)) {
        return IN;
      }
    }
  }
  return HIDDEN;
}

// What is seen of a box: behind what this frame has drawn, or, as long as it has drawn nothing, where the frame before had it.
fn watch(thing: u32, now_: Box, then_: Box) -> u32 {
  let seen = look(view.clip, things[thing].now, now_.center, now_.half, later.late == 1u);
  if (seen != IN || later.late == 1u || (view.flags & FAST) == 0u) {
    return seen;
  }
  return select(IN, HIDDEN, look(view.before, things[thing].before, then_.center, then_.half, true) == HIDDEN);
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
// What there was no room for is counted, and that is told.
fn lacking() {}

@compute @workgroup_size(64)
fn stand(@builtin(global_invocation_id) id: vec3<u32>) {
  if (id.x >= view.things) {
    return;
  }
  let mesh = mesh_of(things[id.x].mesh);
  let seen = watch(id.x, box_of(id.x, mesh, false), box_of(id.x, mesh, true));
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
  let ball = ball_of(thing, at);
  let far = max(distance(ball.xyz, view.eye) - ball.w, view.near);
  return error * things[thing].scale * view.focal > far;
}

fn look_into(item: vec2<u32>, child: u32, alone: bool) {
  let mesh = mesh_of(things[item.x].mesh);
  let at = mesh.nodes + (item.y * 8u + child) * 12u;
  // Where a cluster is chosen is said in one place only, further down: here a little more than that is let through.
  if (!shows(item.x, at + 8u, error_of(mesh.step, words[at + 3u]) * 1.0001)) {
    return;
  }
  let what = words[at + 7u];
  var seen = IN;
  // Where a part of what bends is, only its clusters say.
  if (things[item.x].bones == 0u) {
    let own = Box(triple(at), triple(at + 4u));
    seen = watch(item.x, own, own);
  }
  if (seen == OUT) {
    return;
  }
  if ((what >> 31u) == 1u) {
    // A leaf that is hidden is looked at again cluster by cluster, for each is smaller than all.
    take_all(item.x, what);
  } else if (seen == HIDDEN) {
    put_off(vec2<u32>(item.x, what), NODES);
  } else {
    go_down(vec2<u32>(item.x, what), alone);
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
  let own = opened(mesh, item.x, item.y);
  let seen = watch(item.x, box_of_cluster(own, mesh, at, false), box_of_cluster(own, mesh, at, true));
  if (seen == IN) {
    let to = atomicAdd(&next.many, 1u);
    if (to < next.room) {
      drawn[next.first + to] = own;
      if (to % CLUSTERS == 0u) {
        atomicAdd(&next.y, 1u);
      }
    }
  } else if (seen == HIDDEN) {
    put_off(item, CLUSTERS);
  }
}
