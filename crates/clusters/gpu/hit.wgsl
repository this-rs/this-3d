// How much of the sun and of the lamps gets to a place that a way met, and which colour it has there.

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
@group(1) @binding(2) var sheet: texture_2d<u32>;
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
  let v = corners_of(it, by_eight(it, triangle));
  let from_ = corner_laid(it, vertex_told(it, v.x));
  let right = corner_laid(it, vertex_told(it, v.y)) - from_;
  let down = corner_laid(it, vertex_told(it, v.z)) - from_;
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
    let held = book.held[entry_of(level, vec2<u32>(page))] & 0xffffu;
    if (held == 0u) {
      continue;
    }
    let place = vec2<u32>(at - whole * f32(OWN) + f32(RIM));
    let high = high_of(textureLoad(sheet, sheet_at(held - 1u) + place, 0).x);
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
      let held = lamp_word(block_of(k) + HELD + row * 32u + page.x) & 0xffffu;
      if (held == 0u) {
        continue;
      }
      let place = vec2<u32>(spot - vec2<f32>(page * OWN) + f32(RIM));
      let nearest = bitcast<f32>(textureLoad(sheet, sheet_at(held - 1u) + place, 0).x);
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

// V2 distinguishes unavailable shadow lookup from a physically zero result.
// Same native coarse fallback and page requests; no change to legacy functions.
fn sun_on_v2(p: vec3<f32>, face: vec3<f32>, foot: f32, rough: f32) -> vec2<f32> {
  let sun = the_sun();
  let slant = dot(face, sun.toward);
  if (slant <= 0.0) {
    return vec2<f32>(0.0,1.0);
  }
  if ((view.flags & BRIGHT) != 0u) {
    return vec2<f32>(slant,1.0);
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
    let held = book.held[entry_of(level, vec2<u32>(page))] & 0xffffu;
    if (held == 0u) {
      continue;
    }
    let place = vec2<u32>(at - whole * f32(OWN) + f32(RIM));
    let high = high_of(textureLoad(sheet, sheet_at(held - 1u) + place, 0).x);
    // The surface itself, in the middle of that texel, as high as it may be: what is higher is in the way.
    let off = (floor(at) + 0.5 - at) * texel;
    let own = here.z + (slack_of(foot, texel, rough) - dot(face, sun.right) * off.x - dot(face, sun.up) * off.y) / max(slant, 0.05);
    return vec2<f32>(select(slant,0.0,high>own),1.0);
  }
  return vec2<f32>(0.0,0.0);
}
fn lamps_on_v2(p: vec3<f32>, face: vec3<f32>, foot: f32, rough: f32) -> vec4<f32> {
  var sum = vec3<f32>(0.0);
  var known=true;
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
    var found=false;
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
      let held = lamp_word(block_of(k) + HELD + row * 32u + page.x) & 0xffffu;
      if (held == 0u) {
        continue;
      }
      found=true;
      let place = vec2<u32>(spot - vec2<f32>(page * OWN) + f32(RIM));
      let nearest = bitcast<f32>(textureLoad(sheet, sheet_at(held - 1u) + place, 0).x);
      // The surface itself, in the middle of that texel, as near as it may be: what is nearer is in the way.
      let plane = dot(face, way) + slack_of(foot, 2.0 * on.z / wide, rough);
      let toward = dot(on_face(which, face), vec3<f32>((floor(spot) + 0.5) / wide * 2.0 - 1.0, 1.0));
      if (max(plane, toward) > -1e-4 || nearest * plane >= toward) {
        sum += lamp.light * share;
      }
      break;
    }
    known=known&&found;
  }
  return vec4<f32>(sum,f32(u32(known)));
}
