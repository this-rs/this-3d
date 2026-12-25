// The ways that light is followed along in a frame, to what each meets first. Whoever is done with one takes the next that nobody has: some
// ways are ten times as long as others, and many go side by side.

struct Met {
  // For whoever tells what comes back along those that met something: how many there are, by 64 at a time.
  x: atomic<u32>,
  y: u32,
  z: u32,
  many: atomic<u32>,
  first: u32,
  room: u32,
  late: u32,
  next: atomic<u32>,
}
@group(1) @binding(6) var<storage, read_write> met: Met;

// Numbers that lie as far as can be from those of the tiles beside it (Jimenez 2014).
fn scattered(p: vec2<f32>) -> f32 {
  return fract(52.9829189 * fract(dot(p, vec2<f32>(0.06711056, 0.00583715))));
}


// How many times a way goes on in a frame at the most. A few take much longer than all others, and those would have to wait: a way from a
// tile goes on when that has its turn again, and any other is given up.
const PATIENCE = 16u;

fn leaves(place: vec3<f32>, face: vec3<f32>, way: vec3<f32>) {
  // As the clusters that it meets are told more coarsely, it begins as far over the surface as they may be off.
  let foot = foot_at(place);
  set_out(place + face * foot, way, 0.25 * foot, 1e9, 0.0);
}
// One that goes on from a place that light came to.
fn begin_walk(ways: Ways, id: u32) -> bool {
  let walk = walk_of(id);
  var from_ = walk;
  glow[walk + 5u] = 0u;
  if (glow_word(walk + 3u) == 0u) {
    // Of the sixteen tiles of its block that had their turn, one whose way came to a place of which nothing is known, or each in its turn.
    let block = vec2<u32>(id / WALKERS % ways.blocks.x, id / WALKERS / ways.blocks.x);
    var most = NOBODY_THERE;
    var tile = 0u;
    for (var k = 0u; k < 16u; k++) {
      let turn = (k + 7u * (view.count / 2u) + 4u * id) & 15u;
      let t = turn_of(vec2<u32>(4u * block.x + (turn & 3u), 4u * block.y + (turn >> 2u)), view.count - 1u);
      let there = all(t < view.tiles);
      let at = select(0u, tile_at(vec2<i32>(t)), there);
      let told = select(0u, glow_word(kept_of(at) + 6u) & 3u, there);
      if (told > most) {
        tile = at;
        most = told;
      }
    }
    if (most == NOBODY_THERE) {
      return false;
    }
    from_ = kept_of(tile) + 9u;
    glow[walk + 4u] = 0u;
    glow[walk + 5u] = select(0u, tile + 1u, most == NEW_THERE);
  }
  let place = glow_triple(from_);
  let across = glow_word(from_ + 3u) | 1u;
  seed = mixed(id + mixed(view.count) + 1u);
  let way = opened_out(folded(way_out(opened_out(across), vec2<f32>(chance(), chance()))));
  put_triple(walk, place);
  glow[walk + 3u] = across;
  glow[walk + 6u] = folded(way);
  leaves(place, opened_out(across), way);
  return true;
}
fn begin_again(ways: Ways, id: u32) -> bool {
  let t = tile_again(ways, id);
  let kept = kept_of(select(0u, tile_at(vec2<i32>(t)), all(t < view.tiles)));
  if (any(t >= view.tiles) || (glow_word(kept + 6u) & (NOT_GONE | NOT_DONE)) != 0u) {
    return false;
  }
  set_out(glow_triple(kept), opened_out(glow_word(kept + 3u)), glow_number(kept + 4u), 1e9, 0.0);
  return true;
}
fn begin_first(ways: Ways, id: u32) -> bool {
  let t = tile_first(ways, id);
  if (any(t >= view.tiles)) {
    return false;
  }
  let tile = tile_at(vec2<i32>(t));
  let kept = kept_of(tile);
  let spot = spot_of(tile);
  let far = glow_number(spot + 11u);
  if (far == 0.0) {
    glow[kept + 6u] = NOT_GONE;
    return false;
  }
  let place = glow_triple(spot);
  if (glow_word(kept + 6u) == NOT_DONE && (view.flags & KNOWN) != 0u && distance(glow_triple(kept), place) < 4.0 * far * pixel_wide() * f32(view.tile)) {
    set_out(glow_triple(kept), opened_out(glow_word(kept + 3u)), glow_number(kept + 4u), 1e9, glow_number(kept + 15u));
    return true;
  }
  let normal = opened_out(glow_word(spot + 3u));
  let face = opened_out(glow_word(spot + 7u));
  let at = vec2<f32>(t);
  let u = fract(vec2<f32>(scattered(at), scattered(at.yx + 47.0)) + f32(view.count % 4096u) * vec2<f32>(0.7548776662, 0.5698402910));
  var way = way_out(normal, u);
  let under = dot(way, face);
  if (under < 0.0) {
    way = way - 2.0 * under * face;
  }
  // As it is told to the next frame.
  way = opened_out(folded(way));
  leaves(place, face, way);
  put_triple(kept, going.start);
  glow[kept + 3u] = folded(way);
  glow[kept + 4u] = bitcast<u32>(going.least);
  return true;
}
fn begin(ways: Ways, id: u32) -> bool {
  if (id >= ways.before_tiles) {
    return begin_first(ways, id);
  }
  if ((view.flags & KNOWN) == 0u) {
    if (id < ways.walkers) {
      glow[walk_of(id) + 3u] = 0u;
    }
    return false;
  }
  if (id < ways.walkers) {
    return begin_walk(ways, id);
  }
  return begin_again(ways, id);
}
// What it met is told to whoever knows what comes back from there; what comes from beyond all things is known here.
fn end(ways: Ways, id: u32) {
  let hits = going.done && best.lump != NOBODY && best.front;
  if (hits || id < ways.walkers) {
    glow[MEET_AT + 2u * id] = bitcast<u32>(best.far);
    glow[MEET_AT + 2u * id + 1u] = select(select(select(MET_INSIDE, MET_NOBODY, best.lump == NOBODY), GAVE_UP, !going.done), (best.lump << 8u) | best.triangle, hits);
    let at = atomicAdd(&met.many, 1u);
    glow[MET_AT + at] = ((view.count & 0xffffu) << 16u) | id;
    if (at % 64u == 0u) {
      atomicAdd(&met.x, 1u);
    }
    return;
  }
  // From the inside of something nothing comes.
  let light = select(vec3<f32>(0.0), beyond(going.way), best.lump == NOBODY);
  if (id < ways.before_tiles) {
    if (going.done) {
      let t = tile_again(ways, id);
      tell_change(t, brightness(light) * (0.5 * TURN), glow_number(kept_of(tile_at(vec2<i32>(t))) + 5u));
    }
  } else {
    let tile = tile_at(vec2<i32>(tile_first(ways, id)));
    let kept = kept_of(tile);
    if (going.done) {
      bring(tile, going.way, light * (0.5 * TURN), 1.0);
      glow[kept + 5u] = bitcast<u32>(brightness(light) * (0.5 * TURN));
    }
    glow[kept + 6u] = select(NOT_DONE, NOBODY_THERE, going.done);
    glow[kept + 15u] = bitcast<u32>(going.from_);
  }
}

@compute @workgroup_size(64)
fn follow() {
  find_world();
  let ways = ways_of_frame();
  // Each is read once by all before some go on alone: there are drivers that would not find it later.
  let begun = glow_word(0u) + atomicLoad(&cells[0]);
  var own = select(NOWHERE, 0u, begun == 0x7fffffffu && view.count == 0u);
  var many = 0u;
  for (var k = 0u; k < 65536u; k++) {
    for (var i = 0u; i < 4u && own == NOWHERE; i++) {
      let id = atomicAdd(&met.next, 1u);
      if (id >= ways.all) {
        break;
      }
      if (begin(ways, id)) {
        own = id;
        many = 0u;
      }
    }
    if (own == NOWHERE) {
      if (atomicLoad(&met.next) >= ways.all) {
        break;
      }
      continue;
    }
    go_on_together();
    many++;
    if (going.done || many == PATIENCE) {
      end(ways, own);
      own = NOWHERE;
    }
  }
}
