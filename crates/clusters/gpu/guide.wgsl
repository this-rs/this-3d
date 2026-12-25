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
const GUIDE_NAMES = 724996u;
// And what came of this frame, for each way: how bright, in steps of 1/4096, and how many eighths of a way that is.
const GUIDE_SUMS = 733188u;
// From how many ways one is known at the most: what came long ago is forgotten.
const LATELY = 32.0;
const ANYWHERE = 0.5;

// Where the part of the world that a place is in is told, or nowhere: with `make` it is given the room of one that nobody has asked for
// in some time.
fn guide_here(p: vec3<f32>, make: bool) -> u32 {
  let level = WIDER + u32(clamp(floor(log2(max(distance(p, view.eye) * 0.06 / GRAIN, 1.0))), 0.0, 15.0));
  let c = bitcast<vec3<u32>>(vec3<i32>(floor(p / (GRAIN * f32(1u << level)))));
  let h = mixed(c.x + mixed(c.y + mixed(c.z + mixed(level + 77u))));
  let name = mixed(h ^ (c.x * 73856093u) ^ (c.y * 19349663u) ^ (c.z * 83492791u) ^ level) | 1u;
  var idle = 60u;
  var free = NOWHERE;
  for (var k = 0u; k < 4u; k++) {
    let own = (h + k) % GUIDES_ROOM;
    let at = GUIDE_NAMES + 2u * own;
    let who = atomicLoad(&cells[at]);
    if (who == name) {
      atomicStore(&cells[at + 1u], view.count);
      return GUIDE_AT + GUIDE * own;
    }
    let since = select(view.count - atomicLoad(&cells[at + 1u]), 0x7fffffffu, who == 0u);
    if (since > idle) {
      idle = since;
      free = own;
    }
  }
  if (!make || free == NOWHERE) {
    return NOWHERE;
  }
  let at = GUIDE_NAMES + 2u * free;
  let old = atomicLoad(&cells[at]);
  if (!atomicCompareExchangeWeak(&cells[at], old, name).exchanged) {
    return NOWHERE;
  }
  atomicStore(&cells[at + 1u], view.count);
  for (var k = 0u; k < GUIDE; k += 4u) {
    put_four(GUIDE_AT + GUIDE * free + k, vec4<u32>(0u));
  }
  return GUIDE_AT + GUIDE * free;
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
// A way from a place, and by how much what comes along it counts.
fn way_from(p: vec3<f32>, normal: vec3<f32>, u: vec2<f32>) -> vec4<f32> {
  let at = guide_here(p, false);
  if (at == NOWHERE) {
    return vec4<f32>(way_out(normal, u), 1.0);
  }
  var told: array<vec2<f32>, 64>;
  var bright = 0.0;
  var many = 0.0;
  for (var k = 0u; k < 64u; k += 4u) {
    let four = glow_four(at + k);
    for (var i = 0u; i < 4u; i++) {
      let own = unpack2x16float(four[i]);
      told[k + i] = own;
      bright += own.x * min(own.y, 1.0);
      many += min(own.y, 1.0);
    }
  }
  if (bright == 0.0) {
    return vec4<f32>(way_out(normal, u), 1.0);
  }
  // Of what nobody has looked at it is taken that it is as all others are. And a field that the plane of the surface cuts is in part
  // over it.
  let mean = bright / many;
  var worth: array<f32, 64>;
  var all_ = 0.0;
  for (var k = 0u; k < 64u; k++) {
    let own = (told[k].x * told[k].y + mean) / (told[k].y + 1.0) * (max(dot(way_in(k, vec2<f32>(0.5)), normal), 0.0) + 0.08);
    worth[k] = own;
    all_ += own;
  }
  var way: vec3<f32>;
  if (u.x < ANYWHERE) {
    way = way_out(normal, vec2<f32>(u.x / ANYWHERE, u.y));
  } else {
    var left = (u.x - ANYWHERE) / (1.0 - ANYWHERE) * all_;
    var field = 0u;
    for (; field < 63u && left >= worth[field]; field++) {
      left -= worth[field];
    }
    way = way_in(field, vec2<f32>(clamp(left / max(worth[field], 1e-20), 0.0, 0.999), u.y));
    // One that goes under the surface goes over it instead.
    way = way - 2.0 * min(dot(way, normal), 0.0) * normal;
  }
  let slant = max(dot(way, normal), 1e-4);
  let even = slant * 2.0 / TURN;
  let likely = (worth[field_of(way)] + worth[field_of(way - 2.0 * slant * normal)]) / all_ * (64.0 / (2.0 * TURN));
  return vec4<f32>(way, even / (ANYWHERE * even + (1.0 - ANYWHERE) * likely));
}
