// One way from each tile, to what it meets first: as much light as goes back along it. What lights that place in its turn is known from
// other ways that began near it, of this frame and of those before: they are kept by cells of the world, for each side that one can
// look to.

struct Book {
  sun: vec4<f32>,
  anew: u32,
  coarser: u32,
  free: u32,
  idle: u32,
  used: u32,
  taken: u32,
  doubt: u32,
  most: u32,
  many: array<u32, 12>,
  wanted: array<u32, 1536>,
  stirred: array<u32, 1536>,
  fresh: array<u32, 1536>,
  held: array<u32, 49152>,
  asked: array<atomic<u32>, 1536>,
}
@group(1) @binding(0) var<storage, read> near: array<u32>;
fn near_word(at: u32) -> u32 {
  return near[at];
}
@group(1) @binding(1) var<storage, read_write> book: Book;
@group(1) @binding(2) var<storage, read> atlas: array<u32>;
@group(1) @binding(3) var<storage, read_write> lamps: array<atomic<u32>>;
fn lamp_word(at: u32) -> u32 {
  return atomicLoad(&lamps[at]);
}
@group(1) @binding(4) var<storage, read_write> glow: array<u32>;
fn glow_word(at: u32) -> u32 {
  return glow[at];
}
@group(1) @binding(5) var<storage, read_write> cells: array<atomic<u32>>;

const TURN = 6.283185307179586;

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

// How much of the sun gets to a place, `foot` being how far off it may be. The page is asked for; until it is there, a coarser one
// is looked at.
fn sun_on(p: vec3<f32>, face: vec3<f32>, foot: f32) -> f32 {
  let sun = the_sun();
  let slant = dot(face, sun.toward);
  if (slant <= 0.0) {
    return 0.0;
  }
  if ((view.flags & BRIGHT) != 0u) {
    return slant;
  }
  let first = u32(clamp(ceil(log2(foot / FINEST)), 0.0, f32(LEVELS) - 1.0));
  for (var level = first; level < LEVELS; level++) {
    let texel = texel_of(level);
    // From a little over the surface: there nothing of the surface itself is in the way, however much the light grazes it.
    let here = from_sun(sun, p + face * max(foot, 2.0 * texel));
    let at = here.xy / texel;
    let whole = floor(at / f32(OWN));
    let page = vec2<i32>(whole) - corner_page(sun, level);
    if (any(page < vec2<i32>(0)) || any(page >= vec2<i32>(i32(ACROSS)))) {
      continue;
    }
    if (level == first) {
      atomicOr(&book.asked[word_of(level, vec2<u32>(page))], bit_of(vec2<u32>(page)));
    }
    let held = book.held[entry_of(level, vec2<u32>(page))];
    if (held == 0u) {
      continue;
    }
    let place = vec2<u32>(at - whole * f32(OWN) + f32(RIM));
    let high = high_of(atlas[(held - 1u) * WIDE * WIDE + place.y * WIDE + place.x]);
    return select(slant, 0.0, high > here.z + texel);
  }
  return 0.0;
}
// And of all lamps, as light.
fn lamps_on(p: vec3<f32>, face: vec3<f32>, foot: f32) -> vec3<f32> {
  var sum = vec3<f32>(0.0);
  for (var k = 0u; k < lamp_count(); k++) {
    let at = 16u + 16u * k;
    let way = p - lamp_triple(at);
    if (dot(way, way) >= lamp_number(at + 3u) * lamp_number(at + 3u)) {
      continue;
    }
    let lamp = lamp_of(k);
    let far = length(way);
    let slant = -dot(face, way) / far;
    let share = sent(lamp, -way, far) * slant;
    if (slant <= 0.0 || share <= 0.0) {
      continue;
    }
    if ((lamp.flags & CASTS) == 0u || (view.flags & BRIGHT) != 0u) {
      sum += lamp.light * share;
      continue;
    }
    let first = u32(clamp(ceil(log2(foot * texels_of_lamp(0u) / (2.0 * far))), 0.0, f32(STEPS_OF_LAMP) - 1.0));
    for (var level = first; level < STEPS_OF_LAMP; level++) {
      let wide = texels_of_lamp(level);
      let over = way + face * max(foot, 4.0 * far / wide);
      let which = face_of(over);
      let on = on_face(which, over);
      let spot = clamp((on.xy / on.z * 0.5 + 0.5) * wide, vec2<f32>(0.0), vec2<f32>(wide - 0.01));
      let page = min(vec2<u32>(spot / f32(OWN)), vec2<u32>(pages_of_lamp(level) - 1u));
      let row = lamp_row(which, level, page.y);
      if (level == first) {
        atomicOr(&lamps[block_of(k) + ASKED + row], 1u << page.x);
      }
      let held = lamp_word(block_of(k) + HELD + row * 32u + page.x);
      if (held == 0u) {
        continue;
      }
      let place = vec2<u32>(spot - vec2<f32>(page * OWN) + f32(RIM));
      let nearest = bitcast<f32>(atlas[(held - 1u) * WIDE * WIDE + place.y * WIDE + place.x]);
      if (nearest <= 1.0 / max(on.z - 2.0 * on.z / wide, TOO_NEAR)) {
        sum += lamp.light * share;
      }
      break;
    }
  }
  return sum;
}

// The cells: how large the first are, how many there is room for, and what is told of each. Its name; the light that falls there and how
// many ways that is from; when it was last of use; and what came of this frame, in steps of 1/4096.
const GRAIN = 0.0625;
const CELLS_ROOM = 65536u;
const OF_CELL = 10u;
// Which cell a place is in, for whoever looks to that side. The further away, the larger; and some of the way in between, one or the
// other.
fn cell_level(p: vec3<f32>) -> u32 {
  return u32(clamp(floor(log2(max(distance(p, view.eye) * 0.06 / GRAIN, 1.0)) + chance()), 0.0, 15.0));
}
fn name_of(p: vec3<f32>, n: vec3<f32>, level: u32) -> vec2<u32> {
  let c = bitcast<vec3<u32>>(vec3<i32>(floor(p / (GRAIN * f32(1u << level)))));
  let a = abs(n);
  let axis = select(select(4u + u32(n.z > 0.0), 2u + u32(n.y > 0.0), a.y >= a.z), u32(n.x > 0.0), a.x >= a.y && a.x >= a.z);
  let h = mixed(c.x + mixed(c.y + mixed(c.z + mixed(level * 8u + axis))));
  return vec2<u32>(h, mixed(h ^ (c.x * 73856093u) ^ (c.y * 19349663u) ^ (c.z * 83492791u) ^ (level * 8u + axis)) | 1u);
}
const NOWHERE = 0xffffffffu;
// Where it is told, and, if it is not and `make` says so, where there is room for it.
fn cell_of(name: vec2<u32>, make: bool) -> u32 {
  // Most are where they are looked for first.
  let first = OF_CELL * (name.x % CELLS_ROOM);
  let there = atomicLoad(&cells[first]);
  if (there == name.y) {
    return first;
  }
  var empty = select(NOWHERE, first, there == 0u);
  for (var k = 1u; k < 8u; k++) {
    let at = OF_CELL * ((name.x + k) % CELLS_ROOM);
    let who = atomicLoad(&cells[at]);
    if (who == name.y) {
      return at;
    }
    if (who == 0u && empty == NOWHERE) {
      empty = at;
    }
  }
  if (!make || empty == NOWHERE) {
    return NOWHERE;
  }
  let old = atomicCompareExchangeWeak(&cells[empty], 0u, name.y);
  return select(NOWHERE, empty, old.exchanged || old.old_value == name.y);
}
// The light that falls on a place from others, as far as that is known.
fn known_at(p: vec3<f32>, n: vec3<f32>) -> vec3<f32> {
  let level = cell_level(p);
  // Beside the place itself by up to half a cell: where one ends and the next one begins is not to be seen.
  let off = (vec3<f32>(chance(), chance(), chance()) - 0.5) * GRAIN * f32(1u << level);
  let q = p + off - n * dot(off, n);
  // What is not there is read as well, and then not looked at: some take it ill if some of many read and others do not.
  let at = cell_of(name_of(q, n, level), false);
  let there = at != NOWHERE;
  let own = select(0u, at, there);
  let light = vec3<u32>(atomicLoad(&cells[own + 1u]), atomicLoad(&cells[own + 2u]), atomicLoad(&cells[own + 3u]));
  let many = bitcast<f32>(atomicLoad(&cells[own + 4u]));
  if (there) {
    atomicStore(&cells[own + 5u], view.count);
  }
  return select(vec3<f32>(0.0), bitcast<vec3<f32>>(light), there && many > 0.0);
}
fn learn(p: vec3<f32>, n: vec3<f32>, light: vec3<f32>) {
  let at = cell_of(name_of(p, n, cell_level(p)), true);
  if (at == NOWHERE) {
    return;
  }
  let steps = min(light, vec3<f32>(4000.0)) * 4096.0 + vec3<f32>(chance(), chance(), chance());
  atomicStore(&cells[at + 5u], view.count);
  atomicAdd(&cells[at + 6u], u32(steps.x));
  atomicAdd(&cells[at + 7u], u32(steps.y));
  atomicAdd(&cells[at + 8u], u32(steps.z));
  atomicAdd(&cells[at + 9u], 1u);
}

// What comes from beyond all things: as much, on what has nothing before it, as `above` and `below` say.
fn beyond(way: vec3<f32>) -> vec3<f32> {
  let all = (view.above.rgb + view.below.rgb) / TURN;
  return max(all + (view.above.rgb - view.below.rgb) * (1.5 / TURN * way.y), vec3<f32>(0.0));
}
// How far something may be off where light meets it, in metres: as the clusters are, by so many pixels.
fn foot_at(p: vec3<f32>) -> f32 {
  return max(distance(p, view.eye) / view.focal * near_number(NEAR_OFF), 1e-3);
}

struct Lit {
  // What goes back along the way.
  light: vec3<f32>,
  // Where it was met, what it is across there, and what of the light that falls there it sends on; nobody, if nothing was.
  place: vec3<f32>,
  face: vec3<f32>,
  color: vec3<f32>,
  there: bool,
}
fn follow_one(start: vec3<f32>, way: vec3<f32>, least: f32) -> Lit {
  let met = meets(start, way, least, 1e9);
  if (met.lump == NOBODY) {
    return Lit(beyond(way), vec3<f32>(0.0), vec3<f32>(0.0), vec3<f32>(0.0), false);
  }
  let place = start + way * met.far;
  if (!met.front) {
    // The inside of something: nothing comes from there.
    return Lit(vec3<f32>(0.0), place, vec3<f32>(0.0), vec3<f32>(0.0), false);
  }
  let face = across_at(met, way);
  let at = lump_at(met.lump);
  let color = near_triple(at + 8u);
  let foot = foot_at(place);
  let light = view.sunlight.rgb * sun_on(place, face, foot) + lamps_on(place, face, foot) + known_at(place, face);
  return Lit(color * light * (2.0 / TURN) + near_triple(at + 12u), place, face, color, true);
}

// Numbers that lie as far as can be from those of the tiles beside it (Jimenez 2014).
fn scattered(p: vec2<f32>) -> f32 {
  return fract(52.9829189 * fract(dot(p, vec2<f32>(0.06711056, 0.00583715))));
}

@compute @workgroup_size(8, 8)
fn follow(@builtin(global_invocation_id) id: vec3<u32>) {
  if (any(id.xy >= view.tiles)) {
    return;
  }
  let tile = tile_at(vec2<i32>(id.xy));
  let spot = spot_of(tile);
  let to = soft_of(tile, 0u);
  if (glow_word(spot + 11u) == 0u) {
    glow[to + 7u] = 0u;
    return;
  }
  seed = mixed(tile + mixed(view.count));
  let place = glow_triple(spot);
  let normal = opened_out(glow_word(spot + 3u));
  let face = opened_out(glow_word(spot + 7u));
  // As the clusters that it meets are told more coarsely, it begins as far over the surface as they may be off.
  let foot = foot_at(place);
  let t = vec2<f32>(id.xy);
  let n = f32(view.count % 4096u);
  let u = fract(vec2<f32>(scattered(t), scattered(t.yx + 47.0)) + n * vec2<f32>(0.7548776662, 0.5698402910));
  var way = way_out(normal, u);
  let under = dot(way, face);
  if (under < 0.0) {
    way = way - 2.0 * under * face;
  }
  let met = follow_one(place + face * foot, way, 0.25 * foot);
  // Straight out counts for more, and is more often: each counts the same.
  let light = met.light * (0.5 * TURN);
  let lean = way * brightness(light);
  glow[to + 4u] = pack2x16float(min(light.xy, vec2<f32>(6e4)));
  glow[to + 5u] = pack2x16float(vec2<f32>(min(light.z, 6e4), clamp(lean.x, -6e4, 6e4)));
  glow[to + 6u] = pack2x16float(clamp(lean.yz, vec2<f32>(-6e4), vec2<f32>(6e4)));
  glow[to + 7u] = bitcast<u32>(1.0);
  // Of every fourth tile the way goes on from there: what comes back tells those that meet the same place later.
  if (met.there && ((id.x + 2u * id.y + view.count) & 3u) == 0u) {
    let next = way_out(met.face, vec2<f32>(chance(), chance()));
    let own = foot_at(met.place);
    let further = follow_one(met.place + met.face * own, next, 0.25 * own);
    learn(met.place, met.face, further.light * (0.5 * TURN));
  }
}

// What came of this frame is mixed with what each cell knew. One that nobody has asked for in some time gives its room away.
const LONG_KNOWN = 64.0;
@compute @workgroup_size(64)
fn settle_cells(@builtin(global_invocation_id) id: vec3<u32>) {
  let at = OF_CELL * id.x;
  if (id.x >= CELLS_ROOM || atomicLoad(&cells[at]) == 0u) {
    return;
  }
  if (view.count - atomicLoad(&cells[at + 5u]) > 120u) {
    for (var k = 0u; k < OF_CELL; k++) {
      atomicStore(&cells[at + k], 0u);
    }
    return;
  }
  let many = f32(atomicExchange(&cells[at + 9u], 0u));
  if (many == 0.0) {
    return;
  }
  let known = bitcast<f32>(atomicLoad(&cells[at + 4u]));
  for (var k = 0u; k < 3u; k++) {
    let now = f32(atomicExchange(&cells[at + 6u + k], 0u)) / 4096.0 / many;
    let old = bitcast<f32>(atomicLoad(&cells[at + 1u + k]));
    atomicStore(&cells[at + 1u + k], bitcast<u32>(mix(old, now, many / (many + known))));
  }
  atomicStore(&cells[at + 4u], bitcast<u32>(min(known + many, LONG_KNOWN)));
}
