// The light of each pixel, from who is seen there.

@group(1) @binding(0) var<storage, read> drawn: array<Drawn>;
@group(1) @binding(1) var seen: texture_2d<u32>;
@group(1) @binding(2) var<uniform> table: array<vec4<f32>, 128>;
@group(1) @binding(3) var<storage, read> matters: array<Matter>;
@group(1) @binding(4) var<storage, read> fronts: array<mat3x4<f32>>;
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
}
@group(1) @binding(5) var<storage, read> book: Book;
@group(1) @binding(6) var<storage, read> atlas: array<u32>;
@group(1) @binding(7) var depth: texture_depth_2d;
@group(1) @binding(8) var<storage, read> lamps: array<u32>;
fn lamp_word(at: u32) -> u32 {
  return lamps[at];
}

@group(1) @binding(9) var<storage, read> glow: array<u32>;
fn glow_word(at: u32) -> u32 {
  return glow[at];
}

@vertex
fn whole(@builtin(vertex_index) k: u32) -> @builtin(position) vec4<f32> {
  return vec4<f32>(f32(k & 1u) * 4.0 - 1.0, f32(k >> 1u) * 4.0 - 1.0, 0.0, 1.0);
}

fn chance(k: u32) -> vec3<f32> {
  let h = (k ^ (k >> 15u)) * 0x9e3779b1u;
  return vec3<f32>(vec3<u32>(h, h >> 8u, h >> 16u) & vec3<u32>(255u)) / 255.0;
}

// The corners of the triangle that is seen, one to a column: x, y and w on the screen, and where they are in the world. They are told
// one by one, here and wherever a pixel looks at several things: a loop that nobody can undo keeps them in memory, and takes ten times
// as long.
struct Face {
  clip: mat3x3<f32>,
  world: mat3x3<f32>,
  normal: mat3x3<f32>,
  agree: vec3<f32>,
  // Where they are in the surface itself.
  own: mat3x3<f32>,
}
struct Corner {
  clip: vec3<f32>,
  world: vec3<f32>,
  normal: vec3<f32>,
  agree: f32,
  own: vec3<f32>,
}
fn corner_told(it: Drawn, step: f32, rows: mat3x4<f32>, front: mat3x4<f32>, across: mat3x3<f32>, first: u32, looks: u32, v: u32) -> Corner {
  let spot = place_of(it, v);
  let own = spot * step;
  let look = first + v * looks;
  let agree = select(words[look] >> 22u, words[look + 1u] >> 24u, looks == 2u) & 255u;
  return Corner(vec4<f32>(spot, 1.0) * front, put(rows, own), normalize(across * unfolded(words[look])), f32(agree) / 255.0, own);
}
// The share that each corner has in a place of the screen, from where they are around it.
fn shares(face: Face, at: vec2<f32>) -> vec3<f32> {
  let a = face.clip[0].xy - at * face.clip[0].z;
  let b = face.clip[1].xy - at * face.clip[1].z;
  let c = face.clip[2].xy - at * face.clip[2].z;
  let part = vec3<f32>(b.x * c.y - b.y * c.x, c.x * a.y - c.y * a.x, a.x * b.y - a.y * b.x);
  return part / (part.x + part.y + part.z);
}
fn normal_at(face: Face, part: vec3<f32>) -> vec3<f32> {
  let share = part * face.agree;
  return normalize(face.normal[0] * share.x + face.normal[1] * share.y + face.normal[2] * share.z);
}

// Where a pixel is in the light of the sun: how high it is, and by how much more for each metre that one goes across the light on
// the face that is seen there.
struct Spot {
  at: vec2<f32>,
  high: f32,
  slope: vec2<f32>,
  steep: f32,
}
// Four texels of a row: how much of their weight nothing is above; how much something is, and that by how far above it is.
fn weighed(above: vec4<f32>, weight: vec4<f32>, slack: f32) -> vec3<f32> {
  let dark = select(vec4<f32>(0.0), weight, above > vec4<f32>(slack));
  return vec3<f32>(dot(weight - dark, vec4<f32>(1.0)), dot(dark, vec4<f32>(1.0)), dot(dark, above));
}
fn row_of(start: u32, heights: vec4<f32>, weight: vec4<f32>, slack: f32) -> vec3<f32> {
  return weighed(vec4<f32>(high_of(atlas[start]), high_of(atlas[start + 1u]), high_of(atlas[start + 2u]), high_of(atlas[start + 3u])) - heights, weight, slack);
}
// Four by four texels of a level around it, by a weight that goes to nothing two texels away. In `x`, how many of them nothing is
// above; in `y` and `z`, how much of the rest there is, and how far above it is.
fn looked_at(sun: Sun, level: u32, spot: Spot) -> vec4<f32> {
  let texel = texel_of(level);
  let at = spot.at / texel;
  let whole = floor(at / f32(OWN));
  let page = vec2<i32>(whole) - corner_page(sun, level);
  if (any(page < vec2<i32>(0)) || any(page >= vec2<i32>(i32(ACROSS)))) {
    return vec4<f32>(0.0);
  }
  let held = book.held[entry_of(level, vec2<u32>(page))];
  if (held == 0u) {
    return vec4<f32>(0.0);
  }
  let place = at - whole * f32(OWN) + f32(RIM) - 0.5;
  let first = floor(place);
  let part = place - first;
  let x = vec4<f32>(1.0 - part.x, 1.0, 1.0, part.x);
  let y = vec4<f32>(1.0 - part.y, 1.0, 1.0, part.y);
  let start = (held - 1u) * WIDE * WIDE + (u32(first.y) - 1u) * WIDE + u32(first.x) - 1u;
  // What casts the shadow and what is seen are both off by a little, each by its own.
  let slack = 1.5 * texel * spot.steep;
  let along = spot.high + spot.slope.x * texel * (vec4<f32>(0.0, 1.0, 2.0, 3.0) - 1.0 - part.x);
  let down = spot.slope.y * texel * (vec4<f32>(0.0, 1.0, 2.0, 3.0) - 1.0 - part.y);
  let sum = row_of(start, along + down.x, x * y.x, slack) + row_of(start + WIDE, along + down.y, x * y.y, slack)
    + row_of(start + 2u * WIDE, along + down.z, x * y.z, slack) + row_of(start + 3u * WIDE, along + down.w, x * y.w, slack);
  return vec4<f32>(sum / 9.0, 1.0);
}

// How much of the sun gets to a pixel, past all that stands in its way. `face` is what the surface is across there.
fn sunshine(pixel: vec2<f32>, deep: f32, face: vec3<f32>) -> f32 {
  let sun = the_sun();
  let across = from_sun(sun, face);
  if (across.z <= 0.0) {
    return 0.0;
  }
  let here = from_sun(sun, spot_at(pixel, deep));
  let steep = 1.0 / max(across.z, 0.08);
  let spot = Spot(here.xy, here.z, -across.xy * steep, steep);
  var level = level_at(deep, book.coarser);
  var soft = 0.0;
  if (view.sun.w > 0.0) {
    // As wide as the sun is, seen from there, past what is in its way: twice that is how wide the edge is.
    let around = looked_at(sun, min(level + SOFTER, LEVELS - 1u), spot);
    if (around.y > 0.0) {
      let wide = view.sun.w * around.z / around.y;
      soft = clamp(log2(max(wide / (2.0 * texel_of(level)), 1.0)), 0.0, f32(SOFTER));
    }
  }
  level += u32(soft);
  for (; level < LEVELS; level++) {
    let seen = looked_at(sun, level, spot);
    if (seen.w == 0.0) {
      continue;
    }
    let part = fract(soft);
    if (part == 0.0 || level + 1u >= LEVELS) {
      return seen.x;
    }
    let next = looked_at(sun, level + 1u, spot);
    return select(seen.x, mix(seen.x, next.x, part), next.w > 0.0);
  }
  return 1.0;
}

// Whether something moved in this frame where the shadow of a pixel is looked for.
fn is_stirred(pixel: vec2<f32>, deep: f32) -> bool {
  let sun = the_sun();
  let level = level_at(deep, book.coarser);
  let at = from_sun(sun, spot_at(pixel, deep)).xy;
  let page = vec2<i32>(floor(at / (f32(OWN) * texel_of(level)))) - corner_page(sun, level);
  if ((book.anew & 1u) != 0u || any(page < vec2<i32>(0)) || any(page >= vec2<i32>(i32(ACROSS)))) {
    return true;
  }
  return (book.stirred[word_of(level, vec2<u32>(page))] & bit_of(vec2<u32>(page))) != 0u;
}

// A place that a lamp may light, as a face of the cube around it has it: where it is on the texels of a level, from the corner of the
// face; how near it is, one divided by how far; and by how much more for each texel that one goes on the face that is seen there.
struct Nook {
  lamp: u32,
  face: u32,
  // From the middle of the face, in halves of it, and straight out.
  at: vec3<f32>,
  // What of the plane that is seen there goes with x, with y, and with neither.
  plane: vec3<f32>,
  steep: f32,
}
fn row_by(start: u32, heights: vec4<f32>, weight: vec4<f32>, slack: f32) -> vec3<f32> {
  let above = bitcast<vec4<f32>>(vec4<u32>(atlas[start], atlas[start + 1u], atlas[start + 2u], atlas[start + 3u])) - heights;
  return weighed(above, weight, slack);
}
// Four by four texels of a level around it, as for the sun.
fn looked_at_by(nook: Nook, level: u32) -> vec4<f32> {
  let wide = texels_of_lamp(level);
  let spot = clamp((nook.at.xy / nook.at.z * 0.5 + 0.5) * wide, vec2<f32>(0.0), vec2<f32>(wide - 0.01));
  let page = min(vec2<u32>(spot / f32(OWN)), vec2<u32>(pages_of_lamp(level) - 1u));
  let held = lamps[block_of(nook.lamp) + HELD + lamp_row(nook.face, level, page.y) * 32u + page.x];
  if (held == 0u) {
    return vec4<f32>(0.0);
  }
  let place = spot - vec2<f32>(page * OWN) + f32(RIM) - 0.5;
  let first = floor(place);
  let part = place - first;
  let x = vec4<f32>(1.0 - part.x, 1.0, 1.0, part.x);
  let y = vec4<f32>(1.0 - part.y, 1.0, 1.0, part.y);
  let start = (held - 1u) * WIDE * WIDE + (u32(first.y) - 1u) * WIDE + u32(first.x) - 1u;
  let near = 1.0 / nook.at.z;
  let slope = nook.plane.xy * 2.0 / wide;
  // What casts the shadow and what is seen are both off by a little: a texel and a half, and as much more as the face leans.
  let slack = near * 3.0 / wide * nook.steep;
  let along = near + slope.x * (vec4<f32>(0.0, 1.0, 2.0, 3.0) - 1.0 - part.x);
  let down = slope.y * (vec4<f32>(0.0, 1.0, 2.0, 3.0) - 1.0 - part.y);
  let sum = row_by(start, along + down.x, x * y.x, slack) + row_by(start + WIDE, along + down.y, x * y.y, slack)
    + row_by(start + 2u * WIDE, along + down.z, x * y.z, slack) + row_by(start + 3u * WIDE, along + down.w, x * y.w, slack);
  return vec4<f32>(sum / 9.0, 1.0);
}

// How much of a lamp gets to a pixel, past all that stands in its way. `way` leads there from the lamp, `face` is what the surface is
// across, and `pixel` how large a pixel is there.
fn lamplight(k: u32, lamp: Lamp, way: vec3<f32>, face: vec3<f32>, pixel: f32) -> f32 {
  let which = face_of(way);
  let at = on_face(which, way);
  let turned_ = on_face(which, face);
  let far = length(way);
  // How far the lamp is over the plane of what is seen: next to nothing where its light only grazes it.
  let over = -max(abs(dot(way, face)), 0.08 * far) * select(-1.0, 1.0, dot(way, face) < 0.0);
  let nook = Nook(k, which, at, turned_ / over, far / abs(over));
  var level = level_of_lamp(at.z, pixel, book.coarser);
  var soft = 0.0;
  if (lamp.size > 0.0) {
    // As wide as what shines is, seen from there past what is in its way.
    let search = search_of_lamp(lamp, at.z, level);
    let last = min(u32(search) + 1u, STEPS_OF_LAMP - 1u);
    let around = mix(looked_at_by(nook, u32(search)), looked_at_by(nook, last), fract(search));
    if (around.y > 0.0) {
      let wide = lamp.size * around.z / around.y * at.z;
      soft = clamp(log2(max(wide * texels_of_lamp(level) / (4.0 * at.z), 1.0)), 0.0, search - f32(level));
    }
  }
  level += u32(soft);
  for (; level < STEPS_OF_LAMP; level++) {
    let seen = looked_at_by(nook, level);
    if (seen.w == 0.0) {
      continue;
    }
    let part = fract(soft);
    if (part == 0.0 || level + 1u >= STEPS_OF_LAMP) {
      return seen.x;
    }
    let next = looked_at_by(nook, level + 1u);
    return select(seen.x, mix(seen.x, next.x, part), next.w > 0.0);
  }
  return 1.0;
}

// The light that falls on a pixel from all around, as the tiles around it know it, those the more that lie on the same surface.
fn told_by_tile(c: vec2<i32>, share: f32, place: vec3<f32>, normal: vec3<f32>, wide: f32) -> vec4<f32> {
  if (any(c < vec2<i32>(0)) || any(c >= vec2<i32>(view.tiles))) {
    return vec4<f32>(0.0);
  }
  let it = glow_at(soft_of(tile_at(c), 0u));
  if (it.many == 0.0) {
    return vec4<f32>(0.0);
  }
  let off = abs(dot(it.place - place, normal)) / wide;
  let agree = max(dot(it.normal, normal), 0.0);
  let own = (share + 1e-3) * (max(1.0 - off, 0.0) + 1e-4) * (agree * agree + 1e-3);
  return vec4<f32>(falling(it, normal), 1.0) * own;
}
fn from_around(at: vec2<f32>, place: vec3<f32>, normal: vec3<f32>, otherwise: vec3<f32>) -> vec3<f32> {
  let t = at / f32(view.tile) - 0.5;
  let c = vec2<i32>(floor(t));
  let part = t - floor(t);
  let wide = 2.0 * distance(place, view.eye) * pixel_wide() * f32(view.tile);
  let sum = told_by_tile(c, (1.0 - part.x) * (1.0 - part.y), place, normal, wide) + told_by_tile(c + vec2<i32>(1, 0), part.x * (1.0 - part.y), place, normal, wide)
    + told_by_tile(c + vec2<i32>(0, 1), (1.0 - part.x) * part.y, place, normal, wide) + told_by_tile(c + vec2<i32>(1, 1), part.x * part.y, place, normal, wide);
  if (sum.w == 0.0) {
    return otherwise;
  }
  return sum.rgb / sum.w;
}

// What is seen, how far on the screen it has gone since the frame before, and how much of the sun gets there, with whether something
// moved in its way.
struct Told {
  @location(0) light: vec4<f32>,
  @location(1) moved: vec2<f32>,
  @location(2) lit: vec2<f32>,
}
fn gone(at: vec2<f32>, before: vec4<f32>) -> vec2<f32> {
  if (before.w <= 0.0) {
    return vec2<f32>(4.0);
  }
  let then_ = (before.xy / before.w * vec2<f32>(0.5, -0.5) + 0.5) - view.aside.zw / vec2<f32>(view.size);
  return (at - view.aside.xy) / vec2<f32>(view.size) - then_;
}

@fragment
fn shade(@builtin(position) at: vec4<f32>) -> Told {
  let who = textureLoad(seen, vec2<u32>(at.xy), 0).x;
  if (who == 0xffffffffu) {
    return Told(vec4<f32>(select(sky_light(normalize(way_of(at.xy)), 1.0), decoded(view.behind.rgb), view.show != 0u), 1.0), gone(at.xy, view.before * vec4<f32>(way_of(at.xy), 0.0)), vec2<f32>(1.0, 0.0));
  }
  let it = drawn[who >> 7u];
  let mesh = mesh_of(things[it.thing].mesh);
  let rows = things[it.thing].now;
  let front = fronts[it.thing];
  // A normal goes with the planes that it is across, not with the ways along them.
  let x = vec3<f32>(rows[0].x, rows[1].x, rows[2].x);
  let y = vec3<f32>(rows[0].y, rows[1].y, rows[2].y);
  let z = vec3<f32>(rows[0].z, rows[1].z, rows[2].z);
  let across = mat3x3<f32>(cross(y, z), cross(z, x), cross(x, y));
  let looks = select(1u, 2u, mesh.uv_step > 0.0);
  let first = looks_of(it);
  let a = corner_told(it, mesh.step, rows, front, across, first, looks, corner_of(it, who & 127u, 0u));
  let b = corner_told(it, mesh.step, rows, front, across, first, looks, corner_of(it, who & 127u, 1u));
  let c = corner_told(it, mesh.step, rows, front, across, first, looks, corner_of(it, who & 127u, 2u));
  let face = Face(mat3x3<f32>(a.clip, b.clip, c.clip), mat3x3<f32>(a.world, b.world, c.world), mat3x3<f32>(a.normal, b.normal, c.normal),
    vec3<f32>(a.agree, b.agree, c.agree), mat3x3<f32>(a.own, b.own, c.own));
  let step = 2.0 / vec2<f32>(view.size);
  let place = at.xy * vec2<f32>(step.x, -step.y) + vec2<f32>(-1.0, 1.0);
  let part = shares(face, place);
  let point = face.world[0] * part.x + face.world[1] * part.y + face.world[2] * part.z;
  let normal = normal_at(face, part);
  let agree = clamp(dot(face.agree, part), 0.0, 1.0);
  let own = face.own[0] * part.x + face.own[1] * part.y + face.own[2] * part.z;
  let moved = gone(at.xy, view.before * vec4<f32>(put(things[it.thing].before, own), 1.0));
  let eye = normalize(view.eye - point);
  var light = lit_by(normal, eye, view.sun.xyz, agree);
  var lit = vec2<f32>(1.0, 0.0);
  if (light > 0.0 && (view.flags & BRIGHT) == 0u) {
    let across = cross(face.world[1] - face.world[0], face.world[2] - face.world[0]);
    let deep = textureLoad(depth, vec2<u32>(at.xy), 0);
    lit = vec2<f32>(sunshine(at.xy, deep, normalize(across)), select(0.0, 1.0, is_stirred(at.xy, deep)));
    light *= lit.x;
  }
  if (view.show != 0u && view.show != 4u) {
    let told = select(chance(select(who, it.cluster * 31u + it.thing, view.show == 1u)) * (0.35 + 0.65 * light), normal * 0.5 + 0.5, view.show == 3u);
    return Told(vec4<f32>(decoded(told), 1.0), moved, lit);
  }
  // By how much it turns from this pixel to those beside it, along the axes of the view.
  let axes = mat3x3<f32>(normalize(vec3<f32>(view.clip[0].x, view.clip[1].x, view.clip[2].x)),
    normalize(vec3<f32>(view.clip[0].y, view.clip[1].y, view.clip[2].y)), normalize(vec3<f32>(view.clip[0].w, view.clip[1].w, view.clip[2].w)));
  // Pixels go two by two, from the bottom left: that is how a graphics processor compares them, and the tracer with it.
  let pixel = vec2<u32>(u32(at.x), view.size.y - 1u - u32(at.y));
  let beside = select(-step, step, (pixel & vec2<u32>(1u)) == vec2<u32>(0u));
  let right = abs((normal_at(face, shares(face, place + vec2<f32>(beside.x, 0.0))) - normal) * axes);
  let up = abs((normal_at(face, shares(face, place + vec2<f32>(0.0, beside.y))) - normal) * axes);
  let turned = max(right, up);
  let matter = matters[things[it.thing].matter + (words[mesh.clusters + 16u * it.cluster + 14u] & 0xffffu)];
  let told = surface_of(matter, normal, eye, max(turned.x, max(turned.y, turned.z)), agree);
  var sky = mix(view.below.rgb, view.above.rgb, 0.5 * agree * normal.y + 0.5);
  if ((view.flags & BOUNCED) != 0u) {
    sky = from_around(at.xy, point, normal, sky);
  }
  if (view.show == 4u) {
    return Told(vec4<f32>(sky / PI, 1.0), moved, lit);
  }
  var sum = reflected(told, view.sun.xyz, light) * view.sunlight.rgb * light + sky * told.ambient + matter.emission;
  if (lamp_count() > 0u) {
    let deep = textureLoad(depth, vec2<u32>(at.xy), 0);
    // Where the shadows are looked for is where they were asked for: from how deep it is.
    let place = spot_at(at.xy, deep);
    let across = normalize(cross(face.world[1] - face.world[0], face.world[2] - face.world[0]));
    let part = part_at(part_of(at.xy, deep));
    for (var w = 0u; w * 32u < lamp_count(); w++) {
      var bits = lamps[part + w];
      while (bits != 0u) {
        let k = w * 32u + countTrailingZeros(bits);
        bits &= bits - 1u;
        let lamp = lamp_of(k);
        let way = place - lamp.at;
        let far = length(way);
        var share = sent(lamp, -way, far);
        if (share <= 0.0) {
          continue;
        }
        let to = -way / far;
        let slant = lit_by(normal, eye, to, agree);
        if (slant <= 0.0) {
          continue;
        }
        if ((lamp.flags & CASTS) != 0u && (view.flags & BRIGHT) == 0u) {
          // What looks away from a lamp is in its own shadow.
          if (dot(across, to) <= 0.0) {
            continue;
          }
          share *= lamplight(k, lamp, way, across, pixel_at(deep));
          if (share <= 0.0) {
            continue;
          }
        }
        sum += reflected(told, to, slant) * lamp.light * share * slant;
      }
    }
  }
  return Told(vec4<f32>(past_fog(sum, view.near / textureLoad(depth, vec2<u32>(at.xy), 0)), 1.0), moved, lit);
}
