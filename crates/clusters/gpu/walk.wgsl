// Where each walker of a frame sets out from, and which way it goes: a block of tiles at a time.

// For each walker of the block that has come to an end: which tile it sets out from, one more than its number, and whether it mends it.
var<workgroup> picked: array<vec2<u32>, 8>;

@compute @workgroup_size(8)
fn set_walks(@builtin(workgroup_id) block: vec3<u32>, @builtin(local_invocation_index) local: u32) {
  let ways = ways_of_frame();
  let there = all(block.xy < ways.blocks) && local < WALKERS;
  let first = (block.y * ways.blocks.x + block.x) * WALKERS;
  let walk = walk_of(first + local);
  // Read once by all before some go on alone, for the reason that `follow.wgsl` gives.
  let begun = atomicLoad(&cells[0]);
  if (there && (view.flags & KNOWN) == 0u) {
    put_word(walk + 3u, 0u);
  }
  if (there && local == 0u && (view.flags & KNOWN) != 0u) {
    // Of the sixteen tiles that had their turn, first those whose way came to a place of which nothing is known, and then the others, each
    // in its turn.
    var next = 0u;
    for (var which = NEW_THERE; which >= KNOWN_THERE; which--) {
      for (var k = 0u; k < 16u; k++) {
        let turn = (k + 7u * (view.count / 2u)) & 15u;
        let t = turn_of(vec2<u32>(4u * block.x + (turn & 3u), 4u * block.y + (turn >> 2u)), view.count - 1u);
        if (any(t >= view.tiles)) {
          continue;
        }
        let tile = tile_at(vec2<i32>(t));
        if ((glow_word(kept_of(tile) + 6u) & 3u) != which) {
          continue;
        }
        while (next < WALKERS && glow_word(walk_of(first + next) + 3u) != 0u) {
          next++;
        }
        if (next == WALKERS) {
          break;
        }
        picked[next] = vec2<u32>(tile + 1u, which - KNOWN_THERE);
        next++;
      }
    }
  }
  workgroupBarrier();
  if (!there || (view.flags & KNOWN) == 0u || (begun == 0x7fffffffu && view.count == 0u)) {
    return;
  }
  var from_ = walk;
  var told = glow_word(walk + 4u);
  let own = picked[local];
  if (own.x == 0u && glow_word(walk + 5u) != 0u) {
    // It is not done with the way that it goes.
    return;
  }
  if (own.x != 0u) {
    let kept = kept_of(own.x - 1u);
    from_ = kept + 8u;
    told = (own.x << 8u) | (own.y * MENDS);
    put_word(stop_of(first + local, 0u) + 10u, bitcast<u32>(worth_of(kept)));
  } else if (glow_word(walk + 3u) == 0u) {
    return;
  }
  let place = glow_triple(from_);
  let across = glow_word(from_ + 3u) | 1u;
  // It goes by the tile that it is of, and not by which walker it is.
  seed = mixed(told + mixed(view.count));
  let goes = way_from(place, opened_out(across), vec2<f32>(chance(), chance()));
  put_with(walk, place, across);
  put_four(walk + 4u, vec4<u32>(told, 0u, folded(goes.xyz), bitcast<u32>(goes.w)));
}
