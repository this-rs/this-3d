// Where each walker of a frame sets out from, and which way it goes.

@compute @workgroup_size(4, 2)
fn set_walks(@builtin(global_invocation_id) at: vec3<u32>) {
  let ways = ways_of_frame();
  let block = vec2<u32>(at.x / WALKERS, at.y);
  if (any(block >= ways.blocks)) {
    return;
  }
  let id = (block.y * ways.blocks.x + block.x) * WALKERS + at.x % WALKERS;
  let walk = walk_of(id);
  if ((view.flags & KNOWN) == 0u) {
    put_word(walk + 3u, 0u);
    return;
  }
  var from_ = walk;
  var come = glow_word(walk + 4u);
  var mends = 0u;
  if (glow_word(walk + 3u) == 0u) {
    // Of the sixteen tiles of its block that had their turn, one whose way came to a place of which nothing is known, or each in its turn.
    var most = NOBODY_THERE;
    var tile = 0u;
    for (var k = 0u; k < 16u; k++) {
      let turn = (k + 7u * (view.count / 2u) + 4u * id) & 15u;
      let t = turn_of(vec2<u32>(4u * block.x + (turn & 3u), 4u * block.y + (turn >> 2u)), view.count - 1u);
      let there = all(t < view.tiles);
      let own = select(0u, tile_at(vec2<i32>(t)), there);
      let told = select(0u, glow_word(kept_of(own) + 6u) & 3u, there);
      if (told > most) {
        tile = own;
        most = told;
      }
    }
    if (most == NOBODY_THERE) {
      return;
    }
    from_ = kept_of(tile) + 8u;
    come = 0u;
    mends = select(0u, tile + 1u, most == NEW_THERE);
  }
  let place = glow_triple(from_);
  let across = glow_word(from_ + 3u) | 1u;
  seed = mixed(id + mixed(view.count) + 1u);
  let goes = way_from(place, opened_out(across), vec2<f32>(chance(), chance()));
  put_with(walk, place, across);
  put_four(walk + 4u, vec4<u32>(come, mends, folded(goes.xyz), bitcast<u32>(goes.w)));
}
