// What comes back along the ways that met something: what falls there from the sun and the lamps, and from all else as far as that is known.

struct Book {
  sun: vec4<f32>,
  anew: u32,
  coarser: f32,
  lamps_coarser: f32,
  by_sun: u32,
  free: u32,
  idle: u32,
  used: u32,
  taken: u32,
  young: u32,
  since: u32,
  doubt: u32,
  most: u32,
  many: array<u32, 12>,
  wanted: array<u32, 1536>,
  stirred: array<u32, 1536>,
  fresh: array<u32, 1536>,
  held: array<u32, 49152>,
  asked: array<atomic<u32>, 1536>,
}
@group(1) @binding(1) var<storage, read_write> book: Book;
@group(1) @binding(2) var<storage, read> atlas: array<u32>;
@group(1) @binding(3) var<storage, read_write> lamps: array<atomic<u32>>;
fn lamp_word(at: u32) -> u32 {
  return atomicLoad(&lamps[at]);
}
fn lamp_four(at: u32) -> vec4<u32> {
  return vec4<u32>(lamp_word(at), lamp_word(at + 1u), lamp_word(at + 2u), lamp_word(at + 3u));
}

// How far over the plane of a surface something has to be to stand in its light: where all is told exactly next to nothing, or what
// stands behind a thin wall would be before it; and where it is not, as much as the place and the page may be off.
fn slack_of(foot: f32, texel: f32, rough: f32) -> f32 {
  return min(foot + texel, 2.0 * rough + 0.02 * texel + 1e-3);
}
// The colour of what was met. If a picture lies on it, as 64 texels of it have it or fewer: the page that has those hangs as long as
// anybody may look at it. `wide` is how large a patch of it a way stands for.
@group(1) @binding(6) var colors: texture_2d_array<f32>;
@group(1) @binding(7) var levels: sampler;
fn color_there(lump: u32, triangle: u32, place: vec3<f32>, wide: f32) -> vec3<f32> {
  let own = lump_at(lump);
  let told = near_four(own + LUMP_COLOR);
  let plain = vec3<f32>(unpack2x16float(told.x), unpack2x16float(told.y).x);
  if (!PICTURES || told.z == 0u) {
    return plain;
  }
  let thing = near_word(own + LUMP_THING);
  let mesh = mesh_of(things[thing].mesh);
  let it = opened(mesh, thing, near_word(own + LUMP_CLUSTER));
  // The share that each corner has in the place.
  let size = near_triple(own + 4u) / FINE_STEPS;
  let face = face_at(near_four(faces_at(lump) + 4u * triangle));
  let a = near_triple(own) + face.a * size;
  let b = (face.b - face.a) * size;
  let c = (face.c - face.a) * size;
  let n = cross(b, c);
  let share = vec2<f32>(dot(cross(place - a, c), n), dot(cross(b, place - a), n)) / max(dot(n, n), 1e-30);
  let from_ = corner_laid(it, mesh, corner_of(it, triangle, 0u));
  let right = corner_laid(it, mesh, corner_of(it, triangle, 1u)) - from_;
  let down = corner_laid(it, mesh, corner_of(it, triangle, 2u)) - from_;
  let sides = sides_of(told.z);
  let large = large_levels(sides);
  let texels = sides.size * exp2(-f32(large));
  let across = wide * sqrt(abs(right.x * down.y - right.y * down.x) * texels.x * texels.y / max(length(n), 1e-30));
  let level = large + min(u32(log2(max(across, 1.0)) + 0.5), max(sides.bits.x, sides.bits.y) - large);
  let spot = spot_on(sides, level, inside(from_ + right * share.x + down * share.y, sides.beyond).at);
  let square = square_of(told.z >> 17u);
  return plain * textureSampleLevel(colors, levels, on_sheet(square, spot.at), square.layer, 0.0).rgb;
}

// How much of the sun gets to a place, `foot` being how far off it may be. The page is asked for; until it is there, a coarser one
// is looked at.
fn sun_on(p: vec3<f32>, face: vec3<f32>, foot: f32, rough: f32) -> f32 {
  let sun = the_sun();
  let slant = dot(face, sun.toward);
  if (slant <= 0.0) {
    return 0.0;
  }
  if ((view.flags & BRIGHT) != 0u) {
    return slant;
  }
  let first = u32(clamp(ceil(log2(foot / FINEST) + book.coarser), 0.0, f32(LEVELS) - 1.0));
  for (var level = first; level < LEVELS; level++) {
    let texel = texel_of(level);
    let here = from_sun(sun, p);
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
    // The surface itself, in the middle of that texel, as high as it may be: what is higher is in the way.
    let off = (floor(at) + 0.5 - at) * texel;
    let own = here.z + (slack_of(foot, texel, rough) - dot(face, sun.right) * off.x - dot(face, sun.up) * off.y) / max(slant, 0.05);
    return select(slant, 0.0, high > own);
  }
  return 0.0;
}
// And of all lamps, as light.
fn lamps_on(p: vec3<f32>, face: vec3<f32>, foot: f32, rough: f32) -> vec3<f32> {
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
    let first = u32(clamp(ceil(log2(foot * texels_of_lamp(0u) / (2.0 * far)) + book.lamps_coarser), 0.0, f32(STEPS_OF_LAMP) - 1.0));
    for (var level = first; level < STEPS_OF_LAMP; level++) {
      let wide = texels_of_lamp(level);
      let which = face_of(way);
      let on = on_face(which, way);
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
      // The surface itself, in the middle of that texel, as near as it may be: what is nearer is in the way.
      let plane = dot(face, way) + slack_of(foot, 2.0 * on.z / wide, rough);
      let toward = dot(on_face(which, face), vec3<f32>((floor(spot) + 0.5) / wide * 2.0 - 1.0, 1.0));
      if (max(plane, toward) > -1e-4 || nearest * plane >= toward) {
        sum += lamp.light * share;
      }
      break;
    }
  }
  return sum;
}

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
  let begun = atomicLoad(&cells[0]) + near_word(0u) + book.anew + atlas[0] + lamp_word(0u);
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
