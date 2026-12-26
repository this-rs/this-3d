// Which way to look for light from a place: half of the ways go wherever it may come from, and the others where it came from of late, as
// those before them have told each part of the world. Each counts by as much less as it is likelier to be gone. Whoever uses this
// says by `cells` which buffer holds the names of these parts, and by `glow_four` and `put_word` where they are told.

const TURN = 6.283185307179586;
const NOWHERE = 0xffffffffu;

// Numbers that nobody can tell from chance, one after the other.
var<private> seed: u32;
fn mixed(x: u32) -> u32 {
  let a = x * 747796405u + 2891336453u;
  let b = ((a >> ((a >> 28u) + 4u)) ^ a) * 277803737u;
  return (b >> 22u) ^ b;
}
fn chance() -> f32 {
  seed = mixed(seed);
  return f32(seed >> 8u) / 16777216.0;
}
// Four at once, that go with one number (Jarzynski and Olano 2020): none of them is nothing.
fn four_chances(x: u32) -> vec4<f32> {
  var v = vec4<u32>(x, x ^ 0x9e3779b9u, x + 0x85ebca6bu, ~x) * 1664525u + 1013904223u;
  for (var k = 0u; k < 2u; k++) {
    v.x += v.y * v.w;
    v.y += v.z * v.x;
    v.z += v.x * v.y;
    v.w += v.y * v.z;
    v ^= v >> vec4<u32>(16u);
  }
  return (vec4<f32>(v >> vec4<u32>(8u)) + 0.5) / 16777216.0;
}
// A way out of a surface, the more of them the more it is straight out: what comes along each counts the same.
fn way_out(n: vec3<f32>, u: vec2<f32>) -> vec3<f32> {
  let side = normalize(select(vec3<f32>(-n.y, n.x, 0.0), vec3<f32>(0.0, -n.z, n.y), abs(n.x) < 0.5));
  let r = sqrt(u.x);
  return normalize(side * (r * cos(TURN * u.y)) + cross(n, side) * (r * sin(TURN * u.y)) + n * sqrt(max(1.0 - u.x, 0.0)));
}

// How large the smallest cells are by which light is known in the world, in metres; how much larger, by twos, the parts are of which it
// is told where light comes from; and where their names are: for each, which one it is, and when it was last of use.
const GRAIN = 0.0625;
const WIDER = 1u;
const GUIDE_NAMES = 1445892u;
// And what came of this frame, for each way: how bright, in steps of 1/4096, and how many eighths of a way that is.
const GUIDE_SUMS = 1478660u;
// From how many ways one is known at the most: what came long ago is forgotten.
const LATELY = 32.0;
// In how many places the part of the world is looked for, and given room.
const GUIDE_TRIES = 32u;
const ANYWHERE = 0.5;

// Whether there is room at a place for whoever has that name: it is empty, or it is there already.
fn taken_at(at: u32, name: u32) -> bool {
  var old = atomicCompareExchangeWeak(&cells[at], 0u, name);
  // It may fail for no reason.
  for (var k = 0u; k < 8u && !old.exchanged && old.old_value == 0u; k++) {
    old = atomicCompareExchangeWeak(&cells[at], 0u, name);
  }
  return old.exchanged || old.old_value == name;
}
// Where the part of the world that a place is in is told, or nowhere: with `make` it is given room, if there is any.
fn guide_here(p: vec3<f32>, make: bool) -> u32 {
  let level = WIDER + u32(clamp(floor(log2(max(distance(p, view.eye) * 0.06 / GRAIN, 1.0))), 0.0, 15.0));
  let c = bitcast<vec3<u32>>(vec3<i32>(floor(p / (GRAIN * f32(1u << level)))));
  let h = mixed(c.x + mixed(c.y + mixed(c.z + mixed(level + 77u))));
  let name = mixed(h ^ (c.x * 73856093u) ^ (c.y * 19349663u) ^ (c.z * 83492791u) ^ level) | 1u;
  // Looked for in all the places where it may be, and then, if it is in none of them, given the first that is free. Who finds
  // none is told nothing, and who that is goes by who came first: the table is large enough that it happens to nobody.
  for (var k = 0u; k < select(GUIDE_TRIES, 2u * GUIDE_TRIES, make); k++) {
    let own = (h + k % GUIDE_TRIES) % GUIDES_ROOM;
    let at = GUIDE_NAMES + 2u * own;
    var there = atomicLoad(&cells[at]) == name;
    if (!there && k >= GUIDE_TRIES) {
      there = taken_at(at, name);
    }
    if (there) {
      atomicStore(&cells[at + 1u], view.count);
      return GUIDE_AT + GUIDE * own;
    }
  }
  return NOWHERE;
}
// So bright was what came along a way from there, that counts for so many eighths of one. It is summed up, whoever comes first, and told
// to the next frame.
fn tell_guide(p: vec3<f32>, way: vec3<f32>, light: f32, counts: u32) {
  let at = guide_here(p, true);
  if (at == NOWHERE) {
    return;
  }
  let own = GUIDE_SUMS + 2u * (at - GUIDE_AT + field_of(way));
  atomicAdd(&cells[own], u32(min(light, 1000.0) * 512.0 * f32(counts) + 0.5));
  atomicAdd(&cells[own + 1u], counts);
}
// Four fields that follow one another: how much each is worth to go to from a surface that looks that way. Of what nobody has looked at
// it is taken that it is as all others are; and a field that the plane of the surface cuts is in part over it.
fn worth_of_four(at: u32, k: u32, normal: vec3<f32>, mean: f32) -> vec4<f32> {
  let told = glow_four(at + k);
  let a = unpack2x16float(told.x);
  let b = unpack2x16float(told.y);
  let c = unpack2x16float(told.z);
  let d = unpack2x16float(told.w);
  let many = vec4<f32>(a.y, b.y, c.y, d.y);
  // The middles of the sectors, of which the second four look the other way.
  let x = vec4<f32>(0.9238795, 0.3826834, -0.3826834, -0.9238795);
  let y = vec4<f32>(0.3826834, 0.9238795, 0.9238795, 0.3826834);
  let z = f32(k >> 3u) * 0.25 - 0.875;
  let slant = (normal.x * x + normal.y * y) * select(1.0, -1.0, (k & 4u) != 0u) * sqrt(1.0 - z * z) + normal.z * z;
  return (vec4<f32>(a.x, b.x, c.x, d.x) * many + mean) / (many + 1.0) * (max(slant, vec4<f32>(0.0)) + 0.08);
}
fn worth_of_field(at: u32, field: u32, normal: vec3<f32>, mean: f32) -> f32 {
  return worth_of_four(at, field & ~3u, normal, mean)[field & 3u];
}
// A way from a place, and by how much what comes along it counts. Whoever asks for one has set `seed`.
fn way_from(p: vec3<f32>, normal: vec3<f32>, u: vec2<f32>) -> vec4<f32> {
  let at = guide_here(p, false);
  var bright = 0.0;
  var many = 0.0;
  for (var k = 0u; k < 64u && at != NOWHERE; k += 4u) {
    let told = glow_four(at + k);
    for (var i = 0u; i < 4u; i++) {
      let own = unpack2x16float(told[i]);
      bright += own.x * min(own.y, 1.0);
      many += min(own.y, 1.0);
    }
  }
  if (bright == 0.0) {
    return vec4<f32>(way_out(normal, u), 1.0);
  }
  let mean = bright / many;
  // One of the fields, each as often as it is worth: they run for it, each as fast as that, and the first one there is taken. So when one
  // field is worth more than before, no way goes elsewhere but those that go there now.
  var all_ = 0.0;
  var chosen = 0u;
  var first = 1e30;
  let run = mixed(seed);
  for (var k = 0u; k < 64u; k += 4u) {
    let four = worth_of_four(at, k, normal, mean);
    all_ += dot(four, vec4<f32>(1.0));
    let there = -log(four_chances(run + k)) / max(four, vec4<f32>(1e-20));
    let least = min(min(there.x, there.y), min(there.z, there.w));
    if (least < first) {
      first = least;
      chosen = k + select(select(select(3u, 2u, there.z == least), 1u, there.y == least), 0u, there.x == least);
    }
  }
  var way: vec3<f32>;
  if (u.x >= 1.0 - ANYWHERE) {
    way = way_out(normal, vec2<f32>((u.x - 1.0 + ANYWHERE) / ANYWHERE, u.y));
  } else {
    way = way_in(chosen, vec2<f32>(u.x / (1.0 - ANYWHERE), u.y));
    // One that goes under the surface goes over it instead.
    way = way - 2.0 * min(dot(way, normal), 0.0) * normal;
  }
  let slant = max(dot(way, normal), 1e-4);
  let even = slant * 2.0 / TURN;
  let likely = (worth_of_field(at, field_of(way), normal, mean) + worth_of_field(at, field_of(way - 2.0 * slant * normal), normal, mean)) / all_ * (64.0 / (2.0 * TURN));
  return vec4<f32>(way, even / (ANYWHERE * even + (1.0 - ANYWHERE) * likely));
}
