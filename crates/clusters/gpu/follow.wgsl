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
// many ways that is from; when it was last of use; what came of this frame, in steps of 1/4096; how much of it is another than a frame
// ago; and whether something stands in it.
const GRAIN = 0.0625;
const CELLS_ROOM = 65536u;
const OF_CELL = 13u;
// What a way from there meets nearer than so much of a cell stands in it.
const NARROW = 0.5;
// After them, how much has changed in each block of tiles.
const STIR = 851968u;
const STIR_ALL = 856064u;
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
// Where the cell of a place is, or nowhere, and how large it is. One that something stands in is told by smaller ones, down to the
// smallest: what is on the other side of a wall, or under a stone, has another light.
struct Cell {
  at: u32,
  level: u32,
}
fn cell_here(p: vec3<f32>, n: vec3<f32>, make: bool) -> Cell {
  var level = cell_level(p);
  var at = cell_of(name_of(p, n, level), make);
  for (var k = 0u; k < 16u; k++) {
    let own = select(0u, at, at != NOWHERE);
    if (level == 0u || at == NOWHERE || atomicLoad(&cells[own + 12u]) == 0u) {
      break;
    }
    atomicStore(&cells[own + 5u], view.count);
    level--;
    at = cell_of(name_of(p, n, level), make);
  }
  return Cell(at, level);
}
fn known_in(at: u32) -> vec4<f32> {
  // What is not there is read as well, and then not looked at: some take it ill if some of many read and others do not.
  let there = at != NOWHERE;
  let own = select(0u, at, there);
  let light = vec3<u32>(atomicLoad(&cells[own + 1u]), atomicLoad(&cells[own + 2u]), atomicLoad(&cells[own + 3u]));
  let many = bitcast<f32>(atomicLoad(&cells[own + 4u]));
  if (there) {
    atomicStore(&cells[own + 5u], view.count);
  }
  return select(vec4<f32>(0.0), vec4<f32>(bitcast<vec3<f32>>(light), many), there && many > 0.0 && atomicLoad(&cells[own + 12u]) == 0u);
}
// The light that falls on a place from others, and from how many ways that is known, or none.
fn known_at(p: vec3<f32>, n: vec3<f32>) -> vec4<f32> {
  let own = cell_here(p, n, false);
  // Beside the place itself by up to half a cell: where one ends and the next one begins is not to be seen.
  let off = (vec3<f32>(chance(), chance(), chance()) - 0.5) * GRAIN * f32(1u << own.level);
  let beside = known_in(cell_of(name_of(p + off - n * dot(off, n), n, own.level), false));
  if (beside.w > 0.0) {
    return beside;
  }
  return known_in(own.at);
}
fn learn(p: vec3<f32>, n: vec3<f32>, light: vec3<f32>, far: f32) {
  let own = cell_here(p, n, true);
  var at = own.at;
  if (at == NOWHERE) {
    return;
  }
  if (own.level > 0u && far < NARROW * GRAIN * f32(1u << own.level)) {
    atomicStore(&cells[at + 5u], view.count);
    atomicStore(&cells[at + 12u], 1u);
    at = cell_of(name_of(p, n, own.level - 1u), true);
    if (at == NOWHERE) {
      return;
    }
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
  // Whether it is known what lights that place in its turn; and how bright it is without that, which is the same as long as nobody
  // moves and no lamp changes, whatever is learnt meanwhile.
  known: bool,
  plain: f32,
  far: f32,
}
fn follow_one(start: vec3<f32>, way: vec3<f32>, least: f32) -> Lit {
  let met = meets(start, way, least, 1e9);
  if (met.lump == NOBODY) {
    return Lit(beyond(way), vec3<f32>(0.0), vec3<f32>(0.0), vec3<f32>(0.0), false, true, brightness(beyond(way)), met.far);
  }
  let place = start + way * met.far;
  if (!met.front) {
    // The inside of something: nothing comes from there.
    return Lit(vec3<f32>(0.0), place, vec3<f32>(0.0), vec3<f32>(0.0), false, true, 0.0, met.far);
  }
  let face = across_at(met, way);
  let at = lump_at(met.lump);
  let color = near_triple(at + 8u);
  let foot = foot_at(place);
  let around = known_at(place, face);
  let straight = view.sunlight.rgb * sun_on(place, face, foot) + lamps_on(place, face, foot);
  let own = near_triple(at + 12u);
  return Lit(color * (straight + around.rgb) * (2.0 / TURN) + own, place, face, color, true, around.a > 0.0, brightness(color * straight * (2.0 / TURN) + own), met.far);
}

// Numbers that lie as far as can be from those of the tiles beside it (Jimenez 2014).
fn scattered(p: vec2<f32>) -> f32 {
  return fract(52.9829189 * fract(dot(p, vec2<f32>(0.06711056, 0.00583715))));
}

// Where a way of a frame begins, and which way it goes: the same again, whoever asks and whenever.
struct Begin {
  place: vec3<f32>,
  way: vec3<f32>,
  least: f32,
}
fn begin_of(id: vec2<u32>, count: u32, place: vec3<f32>, normal: vec3<f32>, face: vec3<f32>) -> Begin {
  seed = mixed(tile_at(vec2<i32>(id)) + mixed(count));
  let t = vec2<f32>(id);
  let n = f32(count % 4096u);
  let u = fract(vec2<f32>(scattered(t), scattered(t.yx + 47.0)) + n * vec2<f32>(0.7548776662, 0.5698402910));
  var way = way_out(normal, u);
  let under = dot(way, face);
  if (under < 0.0) {
    way = way - 2.0 * under * face;
  }
  // As the clusters that it meets are told more coarsely, it begins as far over the surface as they may be off.
  let foot = foot_at(place);
  return Begin(place + face * foot, way, 0.25 * foot);
}

// And where one goes on from a place that it met.
fn go_further(tile: u32, count: u32, place: vec3<f32>, face: vec3<f32>) -> Lit {
  seed = mixed(tile + mixed(count) + 1u);
  let next = way_out(face, vec2<f32>(chance(), chance()));
  let foot = foot_at(place);
  return follow_one(place + face * foot, next, 0.25 * foot);
}
// By how much one is another than the other, and what that is a share of: of itself, so that a bright one does not outweigh all
// others, though it counts for a little more.
fn compared(now: f32, then_: f32) -> vec2<u32> {
  let most = max(now, then_);
  let weight = min(sqrt(most), 200.0);
  return vec2<u32>(vec2<f32>(select(0.0, abs(now - then_) / most * weight, most > 0.0), weight) * 4096.0);
}

// What is told of a way beside how bright the place is that it met: how bright that is where it went on from there, or, less than
// nothing, that it did not; that it did not and nothing is known of that place; or that it met none.
const KNOWN_THERE = -1.0;
const NEW_THERE = -2.0;
const NOBODY_THERE = -3.0;
// Four tiles that have their turn in a frame lie in one block of four by two; the first of them, and the others.
fn one_of(block: vec2<u32>, k: u32, count: u32) -> vec2<u32> {
  return turn_of(vec2<u32>(2u * block.x + (k & 1u), 2u * block.y + (k >> 1u)), count);
}

// Some of the ways of the frame before are gone again. Where they bring something else, the light has changed: what is known from
// before is worth less there, by as much. Of every second block the one that went on from the place that it met, and where it went on.
@compute @workgroup_size(8, 8)
fn again(@builtin(global_invocation_id) id: vec3<u32>) {
  let count = view.count - 1u;
  let block = vec2<u32>(2u * id.x + ((id.y + view.count / 2u) & 1u), id.y);
  if ((view.flags & KNOWN) == 0u) {
    return;
  }
  // First all look for theirs, one that went on if there is any, and then all follow it.
  var own_ = vec2<u32>(0u);
  var then_ = 2.0 * NOBODY_THERE;
  for (var k = 0u; k < 4u; k++) {
    let t = one_of(block, (k + id.x) & 3u, count);
    if (any(t >= view.tiles)) {
      continue;
    }
    let spot = spot_of(tile_at(vec2<i32>(t)));
    let told = glow_number(spot + 10u);
    if (glow_word(spot + 11u) != 0u && (told > then_ && then_ < 0.0)) {
      own_ = t;
      then_ = told;
    }
  }
  if (then_ < NOBODY_THERE) {
    return;
  }
  let tile = tile_at(vec2<i32>(own_));
  let spot = spot_of(tile);
  let begin = begin_of(own_, count, glow_triple(spot), opened_out(glow_word(spot + 3u)), opened_out(glow_word(spot + 7u)));
  let met = follow_one(begin.place, begin.way, begin.least);
  let own = compared(met.plain, glow_number(spot + 9u));
  let at = STIR + 2u * ((own_.y / 8u) * ((view.tiles.x + 7u) / 8u) + own_.x / 8u);
  atomicAdd(&cells[at], own.x);
  atomicAdd(&cells[at + 1u], own.y);
  atomicAdd(&cells[STIR_ALL], own.x >> 4u);
  atomicAdd(&cells[STIR_ALL + 1u], own.y >> 4u);
  // And where that went on from there: what is known of that place.
  if (met.there && then_ >= 0.0) {
    let beyond_ = go_further(tile, count, met.place, met.face);
    let cell = cell_here(met.place, met.face, false).at;
    if (cell != NOWHERE) {
      let other = compared(beyond_.plain, then_);
      atomicAdd(&cells[cell + 10u], other.x);
      atomicAdd(&cells[cell + 11u], other.y);
    }
  }
}

@compute @workgroup_size(8, 8)
fn follow(@builtin(global_invocation_id) id: vec3<u32>) {
  let t = turn_of(id.xy, view.count);
  if (any(t >= view.tiles)) {
    return;
  }
  let tile = tile_at(vec2<i32>(t));
  let spot = spot_of(tile);
  glow[spot + 10u] = bitcast<u32>(NOBODY_THERE);
  if (glow_word(spot + 11u) == 0u) {
    return;
  }
  let begin = begin_of(t, view.count, glow_triple(spot), opened_out(glow_word(spot + 3u)), opened_out(glow_word(spot + 7u)));
  let met = follow_one(begin.place, begin.way, begin.least);
  glow[spot + 9u] = bitcast<u32>(met.plain);
  bring(tile, begin.way, met.light * (0.5 * TURN), 1.0);
  if (met.there) {
    glow[spot + 10u] = bitcast<u32>(select(NEW_THERE, KNOWN_THERE, met.known));
    // For whoever goes on from there.
    let to = soft_of(tile, 1u);
    glow[to] = bitcast<u32>(met.place.x);
    glow[to + 1u] = bitcast<u32>(met.place.y);
    glow[to + 2u] = bitcast<u32>(met.place.z);
    glow[to + 3u] = folded(met.face);
    glow[to + 4u] = pack2x16float(met.color.xy);
    glow[to + 5u] = pack2x16float(vec2<f32>(met.color.z, 0.0));
  }
}
// Straight out counts for more, and is more often: each counts the same.
fn bring(tile: u32, way: vec3<f32>, light: vec3<f32>, many: f32) {
  let to = soft_of(tile, 0u);
  let lean = way * brightness(light);
  glow[to + 4u] = pack2x16float(min(light.xy, vec2<f32>(6e4)));
  glow[to + 5u] = pack2x16float(vec2<f32>(min(light.z, 6e4), clamp(lean.x, -6e4, 6e4)));
  glow[to + 6u] = pack2x16float(clamp(lean.yz, vec2<f32>(-6e4), vec2<f32>(6e4)));
  glow[to + 7u] = bitcast<u32>(many);
}

// One way of four goes on from the place that it met: the first that came to one of which nothing is known, or each in its turn. What
// comes back tells those that meet the same place later. Or, half the time, it goes on from where the last one of its block came to: so
// what no way meets first is known too, however many corners light comes around.
@compute @workgroup_size(8, 8)
fn further(@builtin(global_invocation_id) id: vec3<u32>) {
  var own = vec2<u32>(0u);
  var most = NOBODY_THERE;
  for (var k = 0u; k < 4u; k++) {
    let t = one_of(id.xy, (k + view.count / 2u) & 3u, view.count);
    if (any(t >= view.tiles)) {
      continue;
    }
    let told = glow_number(spot_of(tile_at(vec2<i32>(t))) + 10u);
    if (told != NOBODY_THERE && (most == NOBODY_THERE || told < most)) {
      own = t;
      most = told;
    }
  }
  let tile = tile_at(vec2<i32>(own));
  let spot = spot_of(tile);
  let block = id.y * ((view.tiles.x + 3u) / 4u) + id.x;
  let walk = WALK_AT + WALK * min(block, TILES / 8u - 1u);
  let told = (view.flags & KNOWN) != 0u && glow_word(walk + 3u) != 0u;
  if (most == NOBODY_THERE && !told) {
    return;
  }
  let on = told && (most == NOBODY_THERE || (most == KNOWN_THERE && ((id.x + id.y + view.count / 2u) & 1u) == 0u));
  let at = select(soft_of(tile, 1u), walk, on);
  let place = glow_triple(at);
  let face = opened_out(glow_word(at + 3u));
  let beyond_ = go_further(tile, view.count, place, face);
  learn(place, face, beyond_.light * (0.5 * TURN), beyond_.far);
  glow[walk] = bitcast<u32>(beyond_.place.x);
  glow[walk + 1u] = bitcast<u32>(beyond_.place.y);
  glow[walk + 2u] = bitcast<u32>(beyond_.place.z);
  glow[walk + 3u] = select(0u, folded(beyond_.face) | 1u, beyond_.there);
  if (on) {
    return;
  }
  glow[spot + 10u] = bitcast<u32>(beyond_.plain);
  if (most == NEW_THERE) {
    let begin = begin_of(own, view.count, glow_triple(spot), opened_out(glow_word(spot + 3u)), opened_out(glow_word(spot + 7u)));
    let came = glow_at(soft_of(tile, 0u));
    let color = vec3<f32>(unpack2x16float(glow_word(at + 4u)), unpack2x16float(glow_word(at + 5u)).x);
    bring(tile, begin.way, came.light + color * beyond_.light * (0.5 * TURN), 1.0);
  }
}

// What came of this frame is mixed with what each cell knew. One that nobody has asked for in some time gives its room away.
const LONG_KNOWN = 512.0;
const SHORT_KNOWN = 64.0;
@compute @workgroup_size(64)
fn settle_cells(@builtin(global_invocation_id) id: vec3<u32>) {
  if (id.x < BLOCKS_ROOM) {
    // Told to those who go on from the frames before: the share that has changed.
    let sum = f32(atomicExchange(&cells[STIR + 2u * id.x], 0u));
    let all = f32(atomicExchange(&cells[STIR + 2u * id.x + 1u], 0u));
    glow[STIR_AT + id.x] = bitcast<u32>(select(0.0, sum / max(all, 1.0), all > 0.0));
  }
  if (id.x == 0u) {
    let sum = f32(atomicExchange(&cells[STIR_ALL], 0u));
    let all = f32(atomicExchange(&cells[STIR_ALL + 1u], 0u));
    let before = select(1.0, glow_number(UNREST_AT), (view.flags & KNOWN) != 0u);
    glow[UNREST_AT] = bitcast<u32>(max(0.92 * before, sum / max(all, 1.0)));
  }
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
  let changed = f32(atomicExchange(&cells[at + 10u], 0u)) / max(f32(atomicExchange(&cells[at + 11u], 0u)), 1.0);
  let long = mix(LONG_KNOWN, SHORT_KNOWN, smoothstep(0.0, 0.05, glow_number(UNREST_AT)));
  let known = min(min(bitcast<f32>(atomicLoad(&cells[at + 4u])), long), 2.0 / max(changed, 1e-6));
  for (var k = 0u; k < 3u; k++) {
    let now = f32(atomicExchange(&cells[at + 6u + k], 0u)) / 4096.0 / many;
    let old = bitcast<f32>(atomicLoad(&cells[at + 1u + k]));
    // What came of late counts for more, and what came first, when nobody knew much, soon for next to nothing.
    atomicStore(&cells[at + 1u + k], bitcast<u32>(mix(old, now, 2.0 * many / (2.0 * many + known))));
  }
  atomicStore(&cells[at + 4u], bitcast<u32>(known + many));
}
