// What comes back along the ways that met something: what falls there from the sun and the lamps, and from all else as far as that is known.

// How many stretches a walker goes on before it sets out anew, if it does not come to where nobody is.
const LONGEST_WALK = 8u;

// What a walker came to is told to the last places that it went on from. Each has it by as much as all between them send on; and as
// soon as it is far enough behind, or the walk is over, what is known of the last place makes up for the rest, and it is learnt.
fn tell_walk(id: u32, bare: vec3<f32>, color: vec3<f32>, around: vec4<f32>, worth: f32, place: vec3<f32>, face: vec3<f32>, far: f32, there: bool) {
  let walk = walk_of(id);
  let own = glow_word(walk + 4u);
  let come = own & (MENDS - 1u);
  let first = stop_of(id, come);
  // How it came there is told already.
  let came = glow_word(first + 10u);
  put_four(first, glow_four(walk));
  put_with(first + 4u, vec3<f32>(0.0), bitcast<u32>(far));
  put_four(first + 8u, vec4<u32>(color_told(vec3<f32>(1.0)), came, 0u));
  let over = !there || come + 1u >= LONGEST_WALK;
  for (var k = 0u; k < STOPS; k++) {
    if (k <= come) {
      let stop = stop_of(id, come - k);
      let last = glow_four(stop + 8u);
      let sent_on = color_of(last.xy) * worth;
      let told = glow_four(stop + 4u);
      let sum = bitcast<vec3<f32>>(told.xyz) + sent_on * bare;
      let rest = sent_on * color;
      if (over || k + 1u == STOPS) {
        learn(glow_triple(stop), opened_out(glow_word(stop + 3u)), sum + rest * around.rgb, bitcast<f32>(told.w), bitcast<f32>(last.z) * select(UNKNOWN_COUNTS, 1.0, !there || around.a > 0.0));
      } else {
        put_with(stop + 4u, sum, told.w);
        put_four(stop + 8u, vec4<u32>(color_told(rest), last.z, 0u));
      }
    }
  }
  put_with(walk, place, select(folded(face) | 1u, 0u, over));
  put_word(walk + 4u, (own & ~255u) | (come + 1u));
  put_word(walk + 5u, 0u);
  put_word(stop_of(id, come + 1u) + 10u, bitcast<u32>(worth));
}

@compute @workgroup_size(64)
fn back(@builtin(global_invocation_id) index: vec3<u32>) {
  let told = glow_four(MET_AT + MET * index.x);
  let id = told.x & 0xffffu;
  let ways = ways_of_frame();
  // Read once by all before some go on alone, for the reason that `follow.wgsl` gives.
  let begun = atomicLoad(&cells[0]) + near_word(0u) + book.anew + lamp_word(0u);
  if ((told.x >> 16u) != (view.count & 0xffffu) || id >= ways.all || (begun == 0x7fffffffu && view.count == 0u)) {
    return;
  }
  let walks = id < ways.walkers;
  let again = !walks && id < ways.before_tiles;
  // Where it began, and which way it went.
  let walk = walk_of(id);
  var t = vec2<u32>(0u);
  var kept = KEPT_AT;
  var start = vec3<f32>(0.0);
  var way = vec3<f32>(0.0);
  if (walks) {
    start = glow_triple(walk);
    start += opened_out(glow_word(walk + 3u)) * foot_at(start);
    way = opened_out(glow_word(walk + 6u));
  } else {
    if (again) {
      t = tile_again(ways, id);
    } else {
      t = tile_first(ways, id);
    }
    kept = kept_of(tile_at(vec2<i32>(t)));
    start = glow_triple(kept);
    way = opened_out(glow_word(kept + 3u));
  }
  let far = bitcast<f32>(told.y);
  let which = told.z;
  let there = which < MET_INSIDE;
  let lump = select(0u, which >> 8u, there);
  let place = start + way * far;
  let face = across_at(Meeting(far, lump, which & 127u, true, 0u), way);
  seed = mixed(select(id, glow_word(walk + 4u), walks) + mixed(view.count + 3u));
  // What falls there from the sun and the lamps and is sent on, as light that falls on whoever is at the other end; or what comes from
  // beyond all things.
  var bare = select(vec3<f32>(0.0), beyond(way) * (0.5 * TURN), which == MET_NOBODY);
  var color = vec3<f32>(0.0);
  var around = vec4<f32>(0.0);
  if (there) {
    let foot = foot_at(place);
    let rough = near_number(lump_at(lump) + LUMP_OFF);
    color = color_there(lump, which & 127u, place, max(foot, 0.05 * far));
    bare = color * (view.sunlight.rgb * sun_on(place, face, foot, rough) + lamps_on(place, face, foot, rough)) + near_triple(lump_at(lump) + 12u) * (0.5 * TURN);
    if (!again) {
      around = known_at(place, face);
    }
  }
  if (again) {
    tell_change(t, brightness(bare), glow_number(kept + 5u));
    return;
  }
  let falls = bare + color * around.rgb;
  // As long as nobody knows what lights that place in its turn, this counts for little.
  let counts = select(UNKNOWN_COUNTS, 1.0, !there || around.a > 0.0);
  tell_guide(start, way, brightness(falls), select(1u, 8u, !there || around.a > 0.0));
  if (walks) {
    let worth = glow_number(walk + 7u);
    let mends = glow_word(walk + 4u);
    let tile = mends >> 8u;
    if ((mends & MENDS) != 0u && there) {
      // Whoever met the place that it set out from did not know what lights it: now it is told, as if its tile had its turn again.
      let from_ = kept_of(tile - 1u);
      let two = glow_four(from_ + 12u);
      bring(tile - 1u, opened_out(glow_word(from_ + 3u)), (color_of(two.xy) + color_of(two.zw) * falls * worth) * worth_of(from_), counts, distance(glow_triple(from_), glow_triple(from_ + 8u)));
    }
    tell_walk(id, bare, color, around, worth, place, face, far, there);
    return;
  }
  let worth = worth_of(kept);
  bring(tile_at(vec2<i32>(t)), way, falls * worth, counts, far);
  put_four(kept + 4u, vec4<u32>(glow_word(kept + 4u), bitcast<u32>(brightness(bare)), select(select(NEW_THERE, KNOWN_THERE, around.a > 0.0), NOBODY_THERE, !there), 0u));
  put_with(kept + 8u, place, select(0u, folded(face), there));
  put_four(kept + 12u, vec4<u32>(color_told(falls) + vec2<u32>(0u, pack2x16float(vec2<f32>(0.0, worth))), color_told(color)));
}
const UNKNOWN_COUNTS = 0.125;
