// What is known of the light that falls on places that nobody has to see: it is kept by cells of the world, for each side that one can
// look to, by whoever comes by one and goes on from there.

@group(1) @binding(0) var<storage, read> near: array<vec4<u32>>;
fn near_four(at: u32) -> vec4<u32> {
  return near[at >> 2u];
}
fn near_word(at: u32) -> u32 {
  return near[at >> 2u][at & 3u];
}
@group(1) @binding(4) var<storage, read_write> glow: array<vec4<u32>>;
fn glow_four(at: u32) -> vec4<u32> {
  return glow[at >> 2u];
}
fn glow_word(at: u32) -> u32 {
  return glow[at >> 2u][at & 3u];
}
fn put_four(at: u32, v: vec4<u32>) {
  glow[at >> 2u] = v;
}
fn put_word(at: u32, x: u32) {
  glow[at >> 2u][at & 3u] = x;
}
@group(1) @binding(5) var<storage, read_write> cells: array<atomic<u32>>;

// The cells: how many there is room for, and what is told of each. Its name; the light that falls there and how
// many ways that is from; when it was last of use; what came of this frame, in steps of 1/4096; and whether something stands in it, with
// whether that was found in this frame: the others go by it from the next one on, so that it does not matter who came first.
const CELLS_ROOM = 131072u;
const OF_CELL = 11u;
// In how many places a cell is looked for, and given room. Who finds none is told nothing, and who that is goes by who came first:
// there is room for so many that it happens to nobody, as long as fewer places in a row are taken than are asked.
const CELL_TRIES = 16u;
// What a way from there meets nearer than so much of a cell stands in it.
const NARROW = 0.5;
// After them, how much has changed in each block of tiles.
const STIR = 1441792u;
const STIR_ALL = 1445888u;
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
// Where it is told, and, if it is not and `make` says so, where there is room for it.
fn cell_of(name: vec2<u32>, make: bool) -> u32 {
  // Most are where they are looked for first.
  let first = OF_CELL * (name.x % CELLS_ROOM);
  let there = atomicLoad(&cells[first]);
  if (there == name.y) {
    return first;
  }
  var empty = select(CELL_TRIES, 0u, there == 0u);
  for (var k = 1u; k < CELL_TRIES; k++) {
    let at = OF_CELL * ((name.x + k) % CELLS_ROOM);
    let who = atomicLoad(&cells[at]);
    if (who == name.y) {
      return at;
    }
    if (who == 0u) {
      empty = min(empty, k);
    }
  }
  if (!make) {
    return NOWHERE;
  }
  // Somebody else may take the room first: then it goes on to the next one.
  for (var k = empty; k < CELL_TRIES; k++) {
    let at = OF_CELL * ((name.x + k) % CELLS_ROOM);
    if (taken_at(at, name.y)) {
      return at;
    }
  }
  return NOWHERE;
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
    if (level == 0u || at == NOWHERE || (atomicLoad(&cells[own + 10u]) & 1u) == 0u) {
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
  return select(vec4<f32>(0.0), vec4<f32>(bitcast<vec3<f32>>(light), many), there && many > 0.0 && (atomicLoad(&cells[own + 10u]) & 1u) == 0u);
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
// `counts` is for how much of a way it does: one that came to a place of which nobody knows what lights it tells little, and one that set
// out from where many come because it is bright there less than one that few come to.
fn learn(p: vec3<f32>, n: vec3<f32>, light: vec3<f32>, far: f32, counts: f32) {
  let own = cell_here(p, n, true);
  var at = own.at;
  if (at == NOWHERE) {
    return;
  }
  if (own.level > 0u && far < NARROW * GRAIN * f32(1u << own.level)) {
    atomicStore(&cells[at + 5u], view.count);
    atomicOr(&cells[at + 10u], 2u);
    at = cell_of(name_of(p, n, own.level - 1u), true);
    if (at == NOWHERE) {
      return;
    }
  }
  // In eighths: what is less goes to the next one now and then.
  let eighths = u32(min(8.0 * counts, 64.0) + chance());
  let steps = min(light, vec3<f32>(4000.0)) * 512.0 * f32(eighths) + vec3<f32>(chance(), chance(), chance());
  atomicStore(&cells[at + 5u], view.count);
  atomicAdd(&cells[at + 6u], u32(steps.x));
  atomicAdd(&cells[at + 7u], u32(steps.y));
  atomicAdd(&cells[at + 8u], u32(steps.z));
  atomicAdd(&cells[at + 9u], eighths);
}

// What comes from beyond all things: as much, on what has nothing before it, as `above` and `below` say.
fn beyond(way: vec3<f32>) -> vec3<f32> {
  let all = (view.above.rgb + view.below.rgb) / TURN;
  return max(all + (view.above.rgb - view.below.rgb) * (1.5 / TURN * way.y), vec3<f32>(0.0));
}
// How far something may be off where light meets it, in metres: as the clusters are, by so many pixels of when they were told.
fn foot_at(p: vec3<f32>) -> f32 {
  let from_ = bitcast<vec4<f32>>(near_four(NEAR_EYE));
  return max(distance(p, from_.xyz) / from_.w * near_number(NEAR_OFF), 1e-3);
}

// By how much one is another than the other, and what that is a share of: of itself, so that a bright one does not outweigh all
// others, though it counts for a little more.
fn compared(now: f32, then_: f32) -> vec2<u32> {
  let most = max(now, then_);
  let weight = min(sqrt(most), 200.0);
  return vec2<u32>(vec2<f32>(select(0.0, abs(now - then_) / most * weight, most > 0.0), weight) * 4096.0);
}

// What is told of a way beside how bright the place is that it met: that something is known of what lights it, that nothing is, or that it
// met none; that it was never gone; or that it is not done, and goes on when its tile has its turn again.
const KNOWN_THERE = 1u;
const NEW_THERE = 2u;
const NOBODY_THERE = 0u;
const NOT_GONE = 4u;
const NOT_DONE = 8u;
// By how much what comes along the way of a tile counts.
fn worth_of(kept: u32) -> f32 {
  return unpack2x16float(glow_word(kept + 13u)).y;
}
// How close it is that sends the light is one part of how far that is and two tiles more: what next to touches a tile does not outweigh all
// that is further off.
fn bring(tile: u32, way: vec3<f32>, light: vec3<f32>, many: f32, far: f32) {
  let lean = clamp(way * brightness(light), vec3<f32>(-6e4), vec3<f32>(6e4));
  let close = 1.0 / max(far + 2.0 * tile_wide(glow_number(spot_of(tile) + 11u)), 1e-3);
  put_four(soft_of(tile, 0u) + 4u, vec4<u32>(pack2x16float(min(light.xy, vec2<f32>(6e4))), pack2x16float(vec2<f32>(min(light.z, 6e4), lean.x)), pack2x16float(lean.yz), pack2x16float(vec2<f32>(many, close))));
}
// Three numbers and a word.
fn put_with(at: u32, v: vec3<f32>, x: u32) {
  put_four(at, vec4<u32>(bitcast<vec3<u32>>(v), x));
}
fn color_told(c: vec3<f32>) -> vec2<u32> {
  return vec2<u32>(pack2x16float(min(c.xy, vec2<f32>(6e4))), pack2x16float(vec2<f32>(min(c.z, 6e4), 0.0)));
}
fn color_of(told: vec2<u32>) -> vec3<f32> {
  return vec3<f32>(unpack2x16float(told.x), unpack2x16float(told.y).x);
}


// The ways of a frame, by their numbers. The first are those of the walkers: each sets out from where a way of the frame before met
// something, and goes on from there for some frames, a stretch in each. So what no way meets first is known too, however many corners
// light comes around. Others go a way of the frame before again: where it brings something else, the light has
// changed, and what is known from before is worth less there, by as much. And all others go one way from every other tile.
struct Ways {
  blocks: vec2<u32>,
  // How many tiles of a row have their turn, and how many of these are looked at again, across and down.
  half: u32,
  again: vec2<u32>,
  walkers: u32,
  before_tiles: u32,
  all: u32,
}
fn ways_of_frame() -> Ways {
  let blocks = (view.tiles + vec2<u32>(7u, 3u)) / vec2<u32>(8u, 4u);
  let half = (view.tiles.x + 1u) / 2u;
  let again = vec2<u32>((half + 3u) / 4u, (view.tiles.y + 1u) / 2u);
  let walkers = WALKERS * blocks.x * blocks.y;
  let before_tiles = walkers + again.x * again.y;
  return Ways(blocks, half, again, walkers, before_tiles, before_tiles + half * view.tiles.y);
}
// Which tile a way is of that goes again, and which one that goes for the first time.
fn tile_again(ways: Ways, id: u32) -> vec2<u32> {
  let k = id - ways.walkers;
  let at = vec2<u32>(k % ways.again.x, k / ways.again.x);
  return turn_of(vec2<u32>(4u * at.x + ((view.count / 2u + 2u * at.y) & 3u), 2u * at.y + ((view.count / 8u + at.x) & 1u)), view.count - 1u);
}
fn tile_first(ways: Ways, id: u32) -> vec2<u32> {
  let k = id - ways.before_tiles;
  return turn_of(vec2<u32>(k % ways.half, k / ways.half), view.count);
}
// Where one brings something else than a frame ago, all that is known around is worth less.
fn tell_change(t: vec2<u32>, now: f32, then_: f32) {
  let block = (t.y / 8u) * ((view.tiles.x + 7u) / 8u) + t.x / 8u;
  let change = compared(now, then_);
  atomicAdd(&cells[STIR + 2u * block], change.x);
  atomicAdd(&cells[STIR + 2u * block + 1u], change.y);
  atomicAdd(&cells[STIR_ALL], change.x >> 4u);
  atomicAdd(&cells[STIR_ALL + 1u], change.y >> 4u);
}
