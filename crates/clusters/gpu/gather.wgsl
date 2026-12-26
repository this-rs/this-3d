// Which clusters light meets on its way from one surface to another: those of all things around the eye, in sight or not, whose error
// is no more than some pixels from there. The same for every way: what is told of a surface is closed.

@group(1) @binding(4) var<storage, read_write> near: array<atomic<u32>>;
fn near_word(at: u32) -> u32 {
  return atomicLoad(&near[at]);
}

// How many pixels this world may be off by, if there is room for it; how far around the eye it goes, in metres; and what has fewer
// pixels than this has no light to give that anybody would see.
const LEAST_OFF = 2.0;
const AROUND = 200.0;
const SMALL = 3.0;

// All that a frame begins with: a grid with nothing in it, around the eye.
@compute @workgroup_size(256)
fn begin_near(@builtin(global_invocation_id) id: vec3<u32>) {
  if (id.x < LUMPS - HEADS) {
    atomicStore(&near[HEADS + id.x], 0u);
  }
  if (id.x == 0u) {
    atomicStore(&near[NEAR_NOTES], 0u);
    // By what the frame before chose: a world that is as much coarser as there is room for fewer.
    let many = f32(atomicExchange(&near[NEAR_LAST], 0u));
    let room = f32(near_word(NEAR_ROOM));
    var off = max(near_number(NEAR_OFF), LEAST_OFF);
    if (many > 0.95 * room) {
      off = min(off * max(1.1, 1.2 * many / room), 1000.0);
    } else if (many < 0.7 * room) {
      off = max(off * 0.95, LEAST_OFF);
    }
    atomicStore(&near[NEAR_OFF], bitcast<u32>(off));
  }
  if (id.x == 3u) {
    atomicStore(&near[NEAR_EYE + 3u], bitcast<u32>(view.focal));
  }
  if (id.x < 3u) {
    atomicStore(&near[NEAR_EYE + id.x], bitcast<u32>(view.eye[id.x]));
    atomicStore(&near[NEAR_LOW + id.x], 0xffffffffu);
    atomicStore(&near[NEAR_HIGH + id.x], 0u);
  }
}

fn lacking() {}

fn error_of(step: f32, told: u32) -> f32 {
  let most = told & 0xffffu;
  return select(select(bitcast<f32>((most + 256000u) << 12u) * step, 1e30, most == 0xffffu), 0.0, most == 0u);
}
fn shows(thing: u32, at: u32, error: f32) -> bool {
  let ball = ball_of(thing, at);
  let far = max(distance(ball.xyz, view.eye) - ball.w, view.near);
  return error * things[thing].scale * view.focal > far * near_number(NEAR_OFF);
}
// Whether light that comes from a box could be seen from here.
fn counts(thing: u32, center: vec3<f32>, half: vec3<f32>) -> bool {
  let radius = length(half) * things[thing].scale;
  let far = distance(put(things[thing].now, center), view.eye) - radius;
  return far < AROUND && 2.0 * radius * view.focal > SMALL * far;
}

@compute @workgroup_size(64)
fn stand_near(@builtin(global_invocation_id) id: vec3<u32>) {
  if (id.x >= view.things) {
    return;
  }
  let mesh = mesh_of(things[id.x].mesh);
  let own = box_of(id.x, mesh, false);
  if (counts(id.x, own.center, own.half)) {
    go_on(vec2<u32>(id.x, 0u));
  }
}
fn look_into(item: vec2<u32>, child: u32, alone: bool) {
  let mesh = mesh_of(things[item.x].mesh);
  let at = mesh.nodes + (item.y * 8u + child) * 12u;
  if (!shows(item.x, at + 8u, error_of(mesh.step, words[at + 3u]) * 1.0001)) {
    return;
  }
  // Where a part of what bends is, only its clusters say.
  if (things[item.x].bones == 0u && !counts(item.x, triple(at), triple(at + 4u))) {
    return;
  }
  let what = words[at + 7u];
  if ((what >> 31u) == 1u) {
    take_all(item.x, what);
  } else {
    go_down(vec2<u32>(item.x, what), alone);
  }
}
@compute @workgroup_size(64)
fn choose_near(@builtin(global_invocation_id) id: vec3<u32>) {
  if (id.x >= min(now.many, now.room)) {
    return;
  }
  let item = lists[now.first + id.x];
  let mesh = mesh_of(things[item.x].mesh);
  let at = mesh.clusters + 16u * item.y;
  let leaf = mesh.nodes + words[at + 15u];
  if (shows(item.x, at + 8u, error_of(mesh.step, words[at + 3u])) || !shows(item.x, leaf + 8u, error_of(mesh.step, words[leaf + 3u]))) {
    return;
  }
  let own = box_of_cluster(opened(mesh, item.x, item.y), mesh, at, false);
  if (!counts(item.x, own.center, own.half)) {
    return;
  }
  atomicAdd(&near[NEAR_LAST], 1u);
  let to = atomicAdd(&next.many, 1u);
  if (to < next.room) {
    let lump = lump_at(to);
    atomicStore(&near[lump + LUMP_THING], item.x);
    atomicStore(&near[lump + LUMP_CLUSTER], item.y);
    atomicAdd(&next.x, 1u);
  }
}
