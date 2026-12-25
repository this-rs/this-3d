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

// How much a way may spend in a frame. A few take much longer than all others, and those would have to wait: such a one goes on in the next
// frame, or when its tile has its turn again.
const PATIENCE = 40u;

fn leaves(place: vec3<f32>, face: vec3<f32>, way: vec3<f32>, t: f32) {
  // As the clusters that it meets are told more coarsely, it begins as far over the surface as they may be off.
  let foot = foot_at(place);
  set_out(place + face * foot, way, 0.25 * foot, 1e9, t);
}
// One that goes on from a place that light came to.
fn begin_walk(id: u32) -> bool {
  let walk = walk_of(id);
  if (glow_word(walk + 3u) == 0u) {
    return false;
  }
  leaves(glow_triple(walk), opened_out(glow_word(walk + 3u)), opened_out(glow_word(walk + 6u)), glow_number(walk + 5u));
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
    put_word(kept + 6u, NOT_GONE);
    return false;
  }
  let place = glow_triple(spot);
  if (glow_word(kept + 6u) == NOT_DONE && (view.flags & KNOWN) != 0u && distance(glow_triple(kept), place) < 4.0 * far * pixel_wide() * f32(view.tile)) {
    set_out(glow_triple(kept), opened_out(glow_word(kept + 3u)), glow_number(kept + 4u), 1e9, glow_number(kept + 7u));
    return true;
  }
  let goes = glow_word(spot + 9u);
  leaves(place, opened_out(glow_word(spot + 7u)), opened_out(goes), 0.0);
  put_with(kept, going.start, goes);
  put_word(kept + 4u, bitcast<u32>(going.least));
  put_four(kept + 12u, vec4<u32>(0u, pack2x16float(vec2<f32>(0.0, glow_number(spot + 10u))), 0u, 0u));
  return true;
}
fn begin(ways: Ways, id: u32) -> bool {
  if (id >= ways.before_tiles) {
    return begin_first(ways, id);
  }
  if ((view.flags & KNOWN) == 0u) {
    return false;
  }
  if (id < ways.walkers) {
    return begin_walk(id);
  }
  return begin_again(ways, id);
}
// What it met is told to whoever knows what comes back from there.
fn end(ways: Ways, id: u32) {
  if (going.done) {
    // From the inside of something nothing comes.
    let what = select(select(MET_INSIDE, MET_NOBODY, best.lump == NOBODY), (best.lump << 8u) | best.triangle, best.lump != NOBODY && best.front);
    let at = atomicAdd(&met.many, 1u);
    put_four(MET_AT + MET * at, vec4<u32>(((view.count & 0xffffu) << 16u) | id, bitcast<u32>(best.far), what, 0u));
    if (at % 64u == 0u) {
      atomicAdd(&met.x, 1u);
    }
  } else if (id < ways.walkers) {
    // By the time it is done its tile has had its turn again, and is no longer to be mended.
    put_word(walk_of(id) + 4u, glow_word(walk_of(id) + 4u) & ~MENDS);
    put_word(walk_of(id) + 5u, bitcast<u32>(going.t));
  } else if (id >= ways.before_tiles) {
    put_four(kept_of(tile_at(vec2<i32>(tile_first(ways, id)))) + 4u, vec4<u32>(bitcast<u32>(going.least), 0u, NOT_DONE, bitcast<u32>(going.t)));
  }
}

@compute @workgroup_size(64)
fn follow() {
  find_world();
  let ways = ways_of_frame();
  // Each is read once by all before some go on alone: there are drivers that would not find it later.
  let begun = glow_word(0u) + atomicLoad(&cells[0]);
  var own = select(NOWHERE, 0u, begun == 0x7fffffffu && view.count == 0u);
  for (var k = 0u; k < 65536u; k++) {
    for (var i = 0u; i < 4u && own == NOWHERE; i++) {
      let id = atomicAdd(&met.next, 1u);
      if (id >= ways.all) {
        break;
      }
      if (begin(ways, id)) {
        own = id;
      }
    }
    if (own == NOWHERE) {
      if (atomicLoad(&met.next) >= ways.all) {
        break;
      }
      continue;
    }
    go_on_together(PATIENCE);
    // What was met before the place that it has come to is the first; what lies further on may have something before it.
    let waits = may_step() && going.spent >= PATIENCE;
    going.done = going.done || (waits && going.t >= best.far);
    if (going.done || waits) {
      end(ways, own);
      own = NOWHERE;
    }
  }
}
