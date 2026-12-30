// The light of each pixel, from who is seen there.

@group(1) @binding(0) var<storage, read> drawn: array<Drawn>;
@group(1) @binding(1) var seen: texture_2d<u32>;
@group(1) @binding(2) var<uniform> table: array<vec4<f32>, 128>;
@group(1) @binding(3) var<storage, read> matters: array<Matter>;
@group(1) @binding(4) var<storage, read> fronts: array<vec4<u32>>;
fn front_four(at: u32) -> vec4<u32> {
  return fronts[at];
}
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
  asked: array<u32, 1536>,
  busy: array<u32, 1536>,
}
@group(1) @binding(5) var<storage, read> book: Book;
@group(1) @binding(6) var sheet: texture_2d<u32>;
@group(1) @binding(10) var nearest: sampler;
@group(1) @binding(7) var depth: texture_depth_2d;
@group(1) @binding(8) var<storage, read> lamps: array<vec4<u32>>;
fn lamp_word(at: u32) -> u32 {
  return lamps[at >> 2u][at & 3u];
}
fn lamp_four(at: u32) -> vec4<u32> {
  return lamps[at >> 2u];
}

@group(1) @binding(9) var known: texture_2d<u32>;
fn glow_four(at: u32) -> vec4<u32> {
  return vec4<u32>(0u);
}
fn glow_word(at: u32) -> u32 {
  return 0u;
}

@vertex
fn whole(@builtin(vertex_index) k: u32) -> @builtin(position) vec4<f32> {
  return vec4<f32>(f32(k & 1u) * 4.0 - 1.0, f32(k >> 1u) * 4.0 - 1.0, 0.0, 1.0);
}
// Or one of the tiles that `sort.wgsl` found something in for this program: two triangles.
@vertex
fn tile(@builtin(vertex_index) k: u32, @location(0) which: u32) -> @builtin(position) vec4<f32> {
  let corner = SORT_WIDE * (vec2<u32>(which & 0xffffu, which >> 16u) + ((vec2<u32>(50u, 44u) >> vec2<u32>(k)) & vec2<u32>(1u)));
  return vec4<f32>((vec2<f32>(corner) / vec2<f32>(view.size) * 2.0 - 1.0) * vec2<f32>(1.0, -1.0), 0.0, 1.0);
}
// Whether a program lights the pixels of one sort alone, those that have what it was made with, and leaves the others of its tiles to theirs.
override SORTED: bool = false;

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
  // Where they were in the surface itself in the frame before.
  was: mat3x3<f32>,
}
struct Corner {
  clip: vec3<f32>,
  world: vec3<f32>,
  normal: vec3<f32>,
  agree: f32,
  // Along the axes of its surface, where it was there in the frame before, and which way its picture goes, of what bends.
  own: vec3<f32>,
  was: vec3<f32>,
  way: vec3<f32>,
}
// `borne_at` is where its vertices begin among those that bones carry, or nothing, if none does.
const NOT_BORNE = 0u;
fn corner_told(it: Drawn, borne_at: u32, rows: mat3x4<f32>, across: mat3x3<f32>, told: Vertex, v: u32) -> Corner {
  var at = Borne(told.place, told.place, vec3<f32>(0.0), vec3<f32>(0.0));
  if (borne_at != NOT_BORNE) {
    at = borne(borne_at, v);
  } else {
    at.out = unfolded(told.look);
  }
  let own = at.spot * it.step;
  let world = put(rows, own);
  return Corner((view.clip * vec4<f32>(world, 1.0)).xyw, world, normalize(across * at.out), told.agree, own, at.was * it.step, at.way);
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

// The triangle that a pixel shows: its corners, where it is there and what it is across; how far that which casts its shadow may be off
// from it at the most; how wide it is where it is narrowest; and how far the nearest of its edges is; all in metres.
struct Own {
  world: mat3x3<f32>,
  point: vec3<f32>,
  across: vec3<f32>,
  rough: f32,
  narrow: f32,
  edge: f32,
}
fn own_of(world: mat3x3<f32>, point: vec3<f32>, share: vec3<f32>, rough: f32) -> Own {
  let b = world[1] - world[0];
  let c = world[2] - world[0];
  let out = cross(b, c);
  // How wide it is from each edge to the corner on the other side.
  let wide = length(out) / vec3<f32>(length(c - b), length(c), length(b));
  let far = max(share, vec3<f32>(0.0)) * wide;
  // The corners of a large triangle are only known as well as numbers are.
  let whole = max(distance(world[0], point), max(distance(world[1], point), distance(world[2], point)));
  return Own(world, point, normalize(out), rough + 1e-6 * whole, min(wide.x, min(wide.y, wide.z)), min(far.x, min(far.y, far.z)));
}
// By how much more the share of each corner is, for each metre along the axes of the world.
fn more_of(world: mat3x3<f32>) -> mat3x3<f32> {
  let b = world[1] - world[0];
  let c = world[2] - world[0];
  let out = cross(b, c);
  let part = out / dot(out, out);
  return mat3x3<f32>(cross(part, c - b), cross(part, -c), cross(part, b));
}
fn share_of(own: Own, more: mat3x3<f32>) -> vec3<f32> {
  return vec3<f32>(1.0, 0.0, 0.0) + (own.point - own.world[0]) * more;
}

// By how much a texel may be higher than the face that is seen there and still be that face, for one across its light: a texel and a
// half, for what casts the shadow and what is seen are each off by a little; next to nothing where the surface has no cluster that is
// off.
fn slack_of(texel: f32, rough: f32) -> f32 {
  return min(1.5 * texel, 2.0 * rough + 0.01 * texel + 2e-5);
}
// How little a face may turn towards its light: the plane of one that is told by clusters that are off is not known so well.
fn least_of(texel: f32, rough: f32) -> f32 {
  return select(0.08, 0.004, rough < 0.1 * texel);
}

// Four by four texels of a page around a place, in four squares of two by two: where the middle of the first of these is on the sheet;
// whether they are told for a lamp; where among the four in the middle the place is; and how high the face that is seen there is at the
// first texel, with how much more for each to the right and down.
struct Sixteen {
  middle: vec2<f32>,
  lamp: bool,
  part: vec2<f32>,
  high: f32,
  right: f32,
  down: f32,
}
fn sixteen(page: u32, first: vec2<f32>, lamp: bool, part: vec2<f32>, high: f32, slope: vec2<f32>) -> Sixteen {
  return Sixteen(vec2<f32>(sheet_at(page)) + first, lamp, part, high - dot(slope, part + 1.0), slope.x, slope.y);
}
// The texels of a square, in the order that they are read in: how far each is to the right of the first of all, and down from it.
fn right_of(k: u32) -> vec4<f32> {
  return vec4<f32>(0.0, 1.0, 1.0, 0.0) + f32(2u * (k & 1u));
}
fn down_of(k: u32) -> vec4<f32> {
  return vec4<f32>(1.0, 1.0, 0.0, 0.0) + f32(2u * (k >> 1u));
}
// By how much each of a square is higher than that; and what each counts: nothing two texels away from the place.
fn above_of(it: Sixteen, k: u32) -> vec4<f32> {
  let at = it.middle + 2.0 * vec2<f32>(vec2<u32>(k & 1u, k >> 1u));
  let told = textureGather(0, sheet, nearest, at / vec2<f32>(textureDimensions(sheet)));
  let high = select(vec4<f32>(bitcast<vec4<i32>>(told ^ vec4<u32>(0x80000000u))) / 131072.0, bitcast<vec4<f32>>(told), it.lamp);
  return high - (it.high + it.right * right_of(k) + it.down * down_of(k));
}
fn weight_of(it: Sixteen, k: u32) -> vec4<f32> {
  let x = select(vec2<f32>(1.0 - it.part.x, 1.0), vec2<f32>(1.0, it.part.x), (k & 1u) != 0u);
  let y = select(vec2<f32>(1.0 - it.part.y, 1.0), vec2<f32>(1.0, it.part.y), (k >> 1u) != 0u);
  return x.xyyx * y.yyxx / 9.0;
}
// How much of their weight nothing is above; how much something is, and that by how far above it is.
fn weighed(above: vec4<f32>, weight: vec4<f32>, slack: vec4<f32>) -> vec3<f32> {
  let dark = select(vec4<f32>(0.0), weight, above > slack);
  return vec3<f32>(dot(weight - dark, vec4<f32>(1.0)), dot(dark, vec4<f32>(1.0)), dot(dark, above));
}
fn all_of(it: Sixteen, above: mat4x4<f32>, slack: f32) -> vec3<f32> {
  return weighed(above[0], weight_of(it, 0u), vec4<f32>(slack)) + weighed(above[1], weight_of(it, 1u), vec4<f32>(slack))
    + weighed(above[2], weight_of(it, 2u), vec4<f32>(slack)) + weighed(above[3], weight_of(it, 3u), vec4<f32>(slack));
}
// Most places have nothing above them that could be in the way, and that is all there is to know of them.
fn are_all_under(above: mat4x4<f32>, slack: f32) -> bool {
  return all(max(max(above[0], above[1]), max(above[2], above[3])) <= vec4<f32>(slack));
}

// The share that each corner of the triangle has at the first of the texels, and by how much more for each to the right and down.
struct Reach {
  first: vec3<f32>,
  right: vec3<f32>,
  down: vec3<f32>,
}
fn reach_of(here: vec3<f32>, right: vec3<f32>, down: vec3<f32>, part: vec2<f32>) -> Reach {
  return Reach(here - right * (1.0 + part.x) - down * (1.0 + part.y), right, down);
}
// Of a square, a bit for each texel, row after row of the four by four: that lies on the triangle itself; that is not higher than it; that
// lies in its plane.
fn bits_of(k: u32) -> vec4<u32> {
  return vec4<u32>(16u, 32u, 2u, 1u) << vec4<u32>(2u * (k & 1u) + 8u * (k >> 1u));
}
fn marks_of(above: vec4<f32>, own: Reach, exact: f32, k: u32) -> vec3<u32> {
  let x = right_of(k);
  let y = down_of(k);
  let least = min(own.first.x + own.right.x * x + own.down.x * y, min(own.first.y + own.right.y * x + own.down.y * y, own.first.z + own.right.z * x + own.down.z * y));
  let bits = bits_of(k);
  let none = vec4<u32>(0u);
  let one = vec4<u32>(1u);
  return vec3<u32>(dot(select(none, bits, least >= vec4<f32>(0.0)), one), dot(select(none, bits, above <= vec4<f32>(exact)), one), dot(select(none, bits, abs(above) <= vec4<f32>(exact)), one));
}
fn some_of(above: vec4<f32>, it: Sixteen, k: u32, counts: u32, loose: u32, exact: f32, slack: f32) -> vec3<f32> {
  let bits = bits_of(k);
  return weighed(above, select(vec4<f32>(0.0), weight_of(it, k), (vec4<u32>(counts) & bits) != vec4<u32>(0u)), select(vec4<f32>(exact), vec4<f32>(slack), (vec4<u32>(loose) & bits) != vec4<u32>(0u)));
}
// Depth is quantized in 2^-17 m increments (sun.wgsl::height_of).
// Exact casters do not have positive LOD error. Forgive only the receiving
// cluster's LOD and numeric error, not a whole shadow texel.
fn exact_solar_slack(rough: f32, steep: f32) -> f32 {
  return (2.0 * rough + 2.0 / 131072.0) * steep;
}
// Conditional support: receiver-interior texels and coplanar continuation.
// A sliver with no interior texel and no two-by-two continuation is unknown.
fn exact_solar_support(it: Sixteen, above: mat4x4<f32>, own: Reach, exact: f32) -> vec4<f32> {
  let a = above[0];
  let b = above[1];
  let c = above[2];
  let d = above[3];
  let marks = marks_of(a, own, exact, 0u) | marks_of(b, own, exact, 1u) | marks_of(c, own, exact, 2u) | marks_of(d, own, exact, 3u);
  let planar = marks.z & ~marks.x;
  let pairs = planar & (planar >> 1u) & 0x7777u;
  let joined = (pairs & (pairs >> 4u)) != 0u;
  // A blocked interior must not be diluted by an illuminated neighbor.
  let counts = select(select(0u, planar, joined), marks.x, marks.x != 0u);
  let sum = some_of(a, it, 0u, counts, 0u, exact, exact) + some_of(b, it, 1u, counts, 0u, exact, exact)
    + some_of(c, it, 2u, counts, 0u, exact, exact) + some_of(d, it, 3u, counts, 0u, exact, exact);
  let whole = sum.x + sum.y;
  if (whole <= 0.0) {
    return vec4<f32>(0.0);
  }
  return vec4<f32>(sum / whole, 1.0);
}
// The same where some of them may lie beyond the triangle. `exact` is by how much one that lies on it may be higher than it, and `slack`
// by how much any may be. Where two walls meet, some are on the other side of what covers it: under a ceiling the plane of a wall comes
// out on top of it, and the wall does not. So if none that lies on the triangle is in the light, the others count only as a piece of
// the same surface: where they lie in its plane, two by two and not along a line, where another one comes through it. In a corner that
// no texel lies on its neighbours are as good as it is, unless the light only grazes it.
fn beside_an_edge(it: Sixteen, above: mat4x4<f32>, own: Reach, grazed: bool, exact: f32, slack: f32) -> vec3<f32> {
  let a = above[0];
  let b = above[1];
  let c = above[2];
  let d = above[3];
  let marks = marks_of(a, own, exact, 0u) | marks_of(b, own, exact, 1u) | marks_of(c, own, exact, 2u) | marks_of(d, own, exact, 3u);
  let lit = (marks.x & marks.y) != 0u || (marks.x == 0u && !grazed);
  let others = marks.z & ~marks.x;
  let pairs = others & (others >> 1u) & 0x7777u;
  let counts = select(marks.x | select(0u, others, (pairs & (pairs >> 4u)) != 0u), 0xffffu, lit);
  let loose = select(0u, ~marks.x, lit);
  return some_of(a, it, 0u, counts, loose, exact, slack) + some_of(b, it, 1u, counts, loose, exact, slack)
    + some_of(c, it, 2u, counts, loose, exact, slack) + some_of(d, it, 3u, counts, loose, exact, slack);
}
// Which of the two it takes: a triangle that is small is a piece of something round, and its neighbours are as good as it is; and of one
// that goes far enough to all sides none lies beyond.
const LARGE = 8.0;
fn is_edged(own: Own, texel: f32, steep: f32) -> bool {
  return own.narrow >= LARGE * texel && own.edge < 2.83 * texel * steep;
}

// Where a pixel is in the light of the sun: how high it is, and by how much more for each metre that one goes across the light on
// the face that is seen there.
struct Spot {
  at: vec2<f32>,
  high: f32,
  slope: vec2<f32>,
  steep: f32,
}
// In `x`, how many of the texels of a level around it nothing is above; in `y` and `z`, how much of the rest there is, and how far above
// it is; and whether they are there.
fn looked_at(sun: Sun, level: u32, spot: Spot, own: Own) -> vec4<f32> {
  let texel = texel_of(level);
  let at = spot.at / texel;
  let whole = floor(at / f32(OWN));
  let page = vec2<i32>(whole) - corner_page(sun, level);
  if (any(page < vec2<i32>(0)) || any(page >= vec2<i32>(i32(ACROSS)))) {
    return vec4<f32>(0.0);
  }
  let held = book.held[entry_of(level, vec2<u32>(page))] & 0xffffu;
  if (held == 0u) {
    return vec4<f32>(0.0);
  }
  let place = at - whole * f32(OWN) + f32(RIM) - 0.5;
  let first = floor(place);
  let it = sixteen(held - 1u, first, false, place - first, spot.high, spot.slope * texel);
  let exact = slack_of(texel, own.rough) * spot.steep;
  let slack = 1.5 * texel * spot.steep;
  let above = mat4x4<f32>(above_of(it, 0u), above_of(it, 1u), above_of(it, 2u), above_of(it, 3u));
  if (exact_sun()) {
    let more = more_of(own.world);
    let reach = reach_of(share_of(own, more), (sun.right + sun.toward * spot.slope.x) * texel * more, (sun.up + sun.toward * spot.slope.y) * texel * more, it.part);
    return exact_solar_support(it, above, reach, exact_solar_slack(own.rough, spot.steep));
  }
  let edged = is_edged(own, texel, spot.steep);
  if (are_all_under(above, exact) && !(edged && spot.steep > 12.5)) {
    return vec4<f32>(1.0, 0.0, 0.0, 1.0);
  }
  if (edged) {
    let more = more_of(own.world);
    let reach = reach_of(share_of(own, more), (sun.right + sun.toward * spot.slope.x) * texel * more, (sun.up + sun.toward * spot.slope.y) * texel * more, it.part);
    return vec4<f32>(beside_an_edge(it, above, reach, spot.steep > 12.5, exact, slack), 1.0);
  }
  return vec4<f32>(all_of(it, above, select(slack, exact, own.narrow >= LARGE * texel)), 1.0);
}

// How much of the sun gets to a pixel, past all that stands in its way.
fn sunshine(pixel: vec2<f32>, deep: f32, own: Own) -> f32 {
  let sun = the_sun();
  let across = from_sun(sun, own.across);
  if (across.z <= 0.0) {
    return 0.0;
  }
  var level = level_at(deep, book.coarser);
  let steep = 1.0 / max(across.z, least_of(texel_of(level), own.rough));
  let slope = -across.xy * steep;
  // It is looked for where it was asked for, by how deep it is there; how high the face is there it tells itself.
  let here = from_sun(sun, spot_at(pixel, deep)).xy;
  let point = from_sun(sun, own.point);
  let spot = Spot(here, point.z + dot(slope, here - point.xy), slope, steep);
  var soft = 0.0;
  if (view.sun.w > 0.0) {
    // As wide as the sun is, seen from there, past what is in its way: twice that is how wide the edge is.
    let around = looked_at(sun, min(level + SOFTER, LEVELS - 1u), spot, own);
    if (around.y > 0.0) {
      let wide = view.sun.w * around.z / around.y;
      soft = clamp(log2(max(wide / (2.0 * texel_of(level)), 1.0)), 0.0, f32(SOFTER));
    }
  }
  level += u32(soft);
  for (; level < LEVELS; level++) {
    let seen = looked_at(sun, level, spot, own);
    if (seen.w == 0.0) {
      // Absent receiver support is distinct from an absent page. Try the
      // finer level requested by want() before the usual coarser fallback.
      if (exact_sun() && level > 0u) {
        let finer = looked_at(sun, level - 1u, spot, own);
        if (finer.w > 0.0) {
          return finer.x;
        }
      }
      continue;
    }
    let part = fract(soft);
    if (part == 0.0 || level + 1u >= LEVELS) {
      return seen.x;
    }
    let next = looked_at(sun, level + 1u, spot, own);
    return select(seen.x, mix(seen.x, next.x, part), next.w > 0.0);
  }
  // No supported visibility sample is not proof of sunlight.
  return select(1.0, 0.0, exact_sun());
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
  return (book.busy[word_of(level, vec2<u32>(page))] & bit_of(vec2<u32>(page))) != 0u;
}

// A place that a lamp may light, as a face of the cube around it has it: from the middle of the face, in halves of it, and straight out;
// one divided by how far the face that is seen there is, and what of that goes with x and with y.
struct Nook {
  lamp: u32,
  face: u32,
  at: vec3<f32>,
  near: f32,
  plane: vec2<f32>,
  steep: f32,
}
// Four by four texels of a level around it, as for the sun; `way` leads there from the lamp.
fn looked_at_by(nook: Nook, level: u32, way: vec3<f32>, own: Own) -> vec4<f32> {
  let wide = texels_of_lamp(level);
  let spot = clamp((nook.at.xy / nook.at.z * 0.5 + 0.5) * wide, vec2<f32>(0.0), vec2<f32>(wide - 0.01));
  let page = min(vec2<u32>(spot / f32(OWN)), vec2<u32>(pages_of_lamp(level) - 1u));
  let held = lamp_word(block_of(nook.lamp) + HELD + lamp_row(nook.face, level, page.y) * 32u + page.x) & 0xffffu;
  if (held == 0u) {
    return vec4<f32>(0.0);
  }
  let place = spot - vec2<f32>(page * OWN) + f32(RIM) - 0.5;
  let first = floor(place);
  let it = sixteen(held - 1u, first, true, place - first, nook.near, nook.plane * 2.0 / wide);
  let texel = 2.0 * nook.at.z / wide;
  let exact = nook.near * nook.near * slack_of(texel, own.rough) * nook.steep;
  let slack = nook.near * nook.near * 1.5 * texel * nook.steep;
  let above = mat4x4<f32>(above_of(it, 0u), above_of(it, 1u), above_of(it, 2u), above_of(it, 3u));
  let edged = is_edged(own, texel, nook.steep);
  if (are_all_under(above, exact) && !(edged && nook.steep > 12.5)) {
    return vec4<f32>(1.0, 0.0, 0.0, 1.0);
  }
  if (edged) {
    // On the face of the cube a share, divided by how far, goes with x and y as straight as one divided by how far does.
    let more = more_of(own.world);
    let share = share_of(own, more);
    let rest = share - way * more;
    let a = on_face(nook.face, more[0]).xy + rest.x * nook.plane;
    let b = on_face(nook.face, more[1]).xy + rest.y * nook.plane;
    let c = on_face(nook.face, more[2]).xy + rest.z * nook.plane;
    let reach = reach_of(share / nook.at.z, vec3<f32>(a.x, b.x, c.x) * 2.0 / wide, vec3<f32>(a.y, b.y, c.y) * 2.0 / wide, it.part);
    return vec4<f32>(beside_an_edge(it, above, reach, nook.steep > 12.5, exact, slack), 1.0);
  }
  return vec4<f32>(all_of(it, above, select(slack, exact, own.narrow >= LARGE * texel)), 1.0);
}

// How much of a lamp gets to a pixel, past all that stands in its way. `way` leads there from the lamp, and `pixel` is how large a
// pixel is there.
fn lamplight(k: u32, lamp: Lamp, way: vec3<f32>, own: Own, pixel: f32) -> f32 {
  let face = own.across;
  let which = face_of(way);
  let at = on_face(which, way);
  let turned_ = on_face(which, face);
  let far = length(way);
  var level = level_of_lamp(at.z, pixel, book.lamps_coarser);
  // How far the lamp is over the plane of what is seen: next to nothing where its light only grazes it.
  let point = own.point - lamp.at;
  let straight = dot(point, face);
  let over = -max(abs(straight), least_of(2.0 * at.z / texels_of_lamp(level), own.rough) * far) * select(-1.0, 1.0, straight < 0.0);
  let plane = turned_ / over;
  // It is looked for where it was asked for, by how deep it is there; how far the face is there it tells itself.
  let told = on_face(which, point);
  let near = 1.0 / told.z + dot(plane.xy, at.xy / at.z - told.xy / told.z);
  let nook = Nook(k, which, at, near, plane.xy, far / abs(over));
  var soft = 0.0;
  if (lamp.size > 0.0) {
    // As wide as what shines is, seen from there past what is in its way.
    let search = search_of_lamp(lamp, at.z, level);
    let last = min(u32(search) + 1u, STEPS_OF_LAMP - 1u);
    let around = mix(looked_at_by(nook, u32(search), way, own), looked_at_by(nook, last, way, own), fract(search));
    if (around.y > 0.0) {
      let wide = lamp.size * around.z / around.y * at.z;
      soft = clamp(log2(max(wide * texels_of_lamp(level) / (4.0 * at.z), 1.0)), 0.0, search - f32(level));
    }
  }
  level += u32(soft);
  for (; level < STEPS_OF_LAMP; level++) {
    let seen = looked_at_by(nook, level, way, own);
    if (seen.w == 0.0) {
      continue;
    }
    let part = fract(soft);
    if (part == 0.0 || level + 1u >= STEPS_OF_LAMP) {
      return seen.x;
    }
    let next = looked_at_by(nook, level + 1u, way, own);
    return select(seen.x, mix(seen.x, next.x, part), next.w > 0.0);
  }
  return 1.0;
}

// Where many lamps reach a place, to look for what stands in the way of each of them is what takes the time. In a picture told from many
// frames a pixel looks for one of them, by chance, and the likelier the less is known of it; for all of them it takes what the frames
// before found out around it. What was found of that one is put right by as much as it was unlikely: on the average that is what
// all of them would say, and where each lamp is all there or not at all, as it is nearly everywhere, so is every single frame.
struct Looked {
  // How heavy all of them weigh; which one it is that is looked for, how heavy that one weighs, and how much of it is there as far as is
  // known; and what is left of the chance.
  all_: f32,
  which: u32,
  own: f32,
  guess: f32,
  chance: f32,
}
// However well a lamp is known, it is looked for now and then.
const SURE = 0.1;
fn or_this(before: Looked, which: u32, light: vec3<f32>, guess: f32) -> Looked {
  let own = dot(light, vec3<f32>(0.2126, 0.7152, 0.0722)) * max(2.0 * sqrt(guess * (1.0 - guess)), SURE);
  let all_ = before.all_ + own;
  let at = before.chance * all_;
  if (at < own) {
    return Looked(all_, which, own, guess, at / own);
  }
  return Looked(all_, before.which, before.own, before.guess, (at - own) / max(before.all_, 1e-30));
}
// What a lamp brings to a place, before anything of it is sent on from there; and which way it comes from, and how steeply.
struct Brought {
  light: vec3<f32>,
  slant: f32,
  to: vec3<f32>,
}
fn brought(lamp: Lamp, place: vec3<f32>, normal: vec3<f32>, eye: vec3<f32>, agree: f32) -> Brought {
  let way = lamp.at - place;
  let far = length(way);
  let share = sent(lamp, way, far);
  if (share <= 0.0) {
    return Brought(vec3<f32>(0.0), 0.0, way);
  }
  let to = way / far;
  let slant = lit_by(normal, eye, to, agree);
  return Brought(lamp.light * share * slant, slant, to);
}
// Whether a program looks for the shadow of each lamp at each pixel: that is what a frame does that none comes before.
override EACH: bool = true;

// The light that falls on a pixel from all around, as the tiles around it know it, those the more that lie on the same surface; what would
// fall on it if it looked to where it mirrors the eye, which is what facets send back, as if they were as rough as can be; and how much of
// a tile that is from.
struct Around {
  light: vec3<f32>,
  mirrored: vec3<f32>,
  share: f32,
}
fn both(a: Around, b: Around) -> Around {
  return Around(a.light + b.light, a.mirrored + b.mirrored, a.share + b.share);
}
fn told_by_tile(c: vec2<i32>, share: f32, place: vec3<f32>, surface: vec3<f32>, normal: vec3<f32>, mirror: vec3<f32>, wide: f32) -> Around {
  let nobody = Around(vec3<f32>(0.0), vec3<f32>(0.0), 0.0);
  if (any(c < vec2<i32>(0)) || any(c >= vec2<i32>(view.tiles))) {
    return nobody;
  }
  let told = textureLoad(known, c, 0);
  if (told.w == 0u) {
    return nobody;
  }
  let it = opened_out(told.x);
  let off = abs(dot(it, place - view.eye) - bitcast<f32>(told.y)) / wide;
  // Compare the unperturbed surface normal, as leave.wgsl does when it
  // records the tile. The material normal affects angular shading below,
  // not whether the tile lies on this surface.
  let agree = clamp(dot(it, surface), 0.0, 1.0);
  // 16-bit octahedral coordinate half-step h: unfold error <=2*sqrt(3)*h;
  // norm of unfolded vector >=1/sqrt(3), normalize error <=12*h.
  // Eight f32 unit-scale ulps cover dot/unfold arithmetic. In particular a
  // perpendicular face or a geometrically out-of-reach plane has zero weight.
  let normal_error = 6.0 / 32767.0 + 8.0 * 1.1920929e-7;
  if (share <= 0.0 || off >= 1.0 || agree <= normal_error) {
    return nobody;
  }
  let a2 = agree * agree;
  let a4 = a2 * a2;
  let own = share * (1.0 - off) * a4 * a4;
  let falls = falling_from(told, it, normal, mirror);
  return Around(falls.light * own, falls.mirrored * own, own);
}
fn from_around(at: vec2<f32>, place: vec3<f32>, surface: vec3<f32>, normal: vec3<f32>, mirror: vec3<f32>, otherwise: vec3<f32>) -> Around {
  let t = at / f32(view.tile) - 0.5;
  let wide = 0.5 * tile_wide(distance(place, view.eye));
  var sum = Around(vec3<f32>(0.0), vec3<f32>(0.0), 0.0);
  if ((view.flags & STEADY) != 0u) {
    // One tile by chance, as often as it is near: from many frames that comes to the same.
    let c = at + 5.588238 * f32(view.count % 64u);
    let u = fract(52.9829189 * fract(vec2<f32>(dot(c, vec2<f32>(0.06711056, 0.00583715)), dot(c.yx + 31.0, vec2<f32>(0.06711056, 0.00583715)))));
    sum = told_by_tile(vec2<i32>(floor(t + u)), 1.0, place, surface, normal, mirror, wide);
  }
  if (sum.share <= 0.25) {
    // It lies elsewhere, or a single frame has to do: all four around.
    sum = Around(vec3<f32>(0.0), vec3<f32>(0.0), 0.0);
    let first = vec2<i32>(floor(t));
    let part = t - floor(t);
    sum = told_by_tile(first, (1.0 - part.x) * (1.0 - part.y), place, surface, normal, mirror, wide);
    sum = both(sum, told_by_tile(first + vec2<i32>(1, 0), part.x * (1.0 - part.y), place, surface, normal, mirror, wide));
    sum = both(sum, told_by_tile(first + vec2<i32>(0, 1), (1.0 - part.x) * part.y, place, surface, normal, mirror, wide));
    sum = both(sum, told_by_tile(first + vec2<i32>(1, 1), part.x * part.y, place, surface, normal, mirror, wide));
  }
  if (sum.share == 0.0) {
    return Around(otherwise, otherwise, 0.0);
  }
  return Around(sum.light / sum.share, sum.mirrored / sum.share, 1.0);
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

// What comes back along the way that a smooth surface sends the eye, one for each two by two pixels, and how far from the eye that way
// began (`glance.wgsl`, `shine.wgsl`).
@group(1) @binding(17) var glossy: texture_2d<f32>;
// And which way each of them went.
@group(1) @binding(18) var glossy_way: texture_2d<u32>;

// What one of those ways tells of a pixel that is `ahead` of the eye and sends it along `goes`: its light; how much of it left from as
// far as the pixel is, nothing if from nearer or farther; and how far its way is from that of the pixel.
struct Tells {
  light: vec3<f32>,
  level: f32,
  apart: f32,
}
fn tells_of(c: vec2<i32>, ahead: f32, goes: vec3<f32>) -> Tells {
  if (any(c < vec2<i32>(0)) || any(c >= vec2<i32>((view.size + 1u) / 2u))) {
    return Tells(vec3<f32>(0.0), 0.0, 0.0);
  }
  let told = textureLoad(glossy, c, 0);
  if (told.a == 0.0) {
    return Tells(vec3<f32>(0.0), 0.0, 0.0);
  }
  let level = max(1.0 - abs(abs(told.a) - ahead) / (0.05 * ahead), 0.0);
  return Tells(told.rgb, level, length(opened_out(textureLoad(glossy_way, c, 0).x) - goes));
}

// What the eye sees in a surface that sends it along `goes`, as the four ways around the pixel tell it: of those that left from about as
// far as the pixel is, and go as it does, by what the nearest of them says of how the surface turns there (`stands_for`). Where none
// of the four does, as on a face that is one pixel thin between two that are turned elsewhere, it is what is known for its tile, as
// for all that is rougher; and the rougher the surface, the more of it is that.
fn seen_in(at: vec2<f32>, ahead: f32, roughness: f32, goes: vec3<f32>, otherwise: vec3<f32>) -> vec3<f32> {
  let t = (at - 0.5 - vec2<f32>(turn_in_block())) * 0.5;
  let first = vec2<i32>(floor(t));
  let part = t - floor(t);
  var all: array<Tells, 4>;
  var nearest = 2.0;
  for (var k = 0; k < 4; k++) {
    all[k] = tells_of(first + vec2<i32>(k & 1, k >> 1u), ahead, goes);
    if (all[k].level > AT_ALL) {
      nearest = min(nearest, all[k].apart);
    }
  }
  var sum = vec3<f32>(0.0);
  var whole = 0.0;
  var best = 0.0;
  for (var k = 0; k < 4; k++) {
    let counts = all[k].level * stands_for(all[k].apart, nearest);
    let by = select(1.0 - part, part, vec2<bool>((k & 1) != 0, (k >> 1u) != 0));
    let own = (by.x * by.y + 1e-3) * counts;
    sum += all[k].light * own;
    whole += own;
    best = max(best, counts);
  }
  if (best <= AT_ALL) {
    return otherwise;
  }
  return mix(otherwise, sum / whole, clamp((GLOSSY - roughness) / (GLOSSY - 0.1), 0.0, 1.0));
}

// Whether a program can show something else than what is seen: which triangles there are, how fine they are, and the like.
override SHOWS: bool = true;

@fragment
fn shade(@builtin(position) at: vec4<f32>) -> Told {
  let show = select(0u, view.show, SHOWS);
  let who = textureLoad(seen, vec2<u32>(at.xy), 0).x;
  if (who == 0xffffffffu) {
    if (SORTED && PICTURES) {
      discard;
    }
    return Told(vec4<f32>(select(sky_light(normalize(way_of(at.xy)), 1.0), decoded(view.behind.rgb), show != 0u), 1.0), gone(at.xy, view.before * vec4<f32>(way_of(at.xy), 0.0)), vec2<f32>(1.0, 0.0));
  }
  let it = drawn[who >> 7u];
  var plain = matters[it.matter];
  if (SORTED && (wears(plain.sides) && it.uv_step > 0.0) != PICTURES) {
    discard;
    return Told(vec4<f32>(0.0), vec2<f32>(0.0), vec2<f32>(0.0));
  }
  let rows = things[it.thing].now;
  let across = across_of(rows);
  var borne_at = NOT_BORNE;
  if (hangs(it)) {
    borne_at = borne_of(who >> 7u);
  }
  let v = corners_of(it, who & 127u);
  let told_a = vertex_told(it, v.x);
  let told_b = vertex_told(it, v.y);
  let told_c = vertex_told(it, v.z);
  let a = corner_told(it, borne_at, rows, across, told_a, v.x);
  let b = corner_told(it, borne_at, rows, across, told_b, v.y);
  let c = corner_told(it, borne_at, rows, across, told_c, v.z);
  var normals = mat3x3<f32>(a.normal, b.normal, c.normal);
  if (borne_at != NOT_BORNE && (it.led & FACETED) != 0u) {
    let flat_ = normalize(cross(b.world - a.world, c.world - a.world));
    normals = mat3x3<f32>(flat_, flat_, flat_);
  }
  let face = Face(mat3x3<f32>(a.clip, b.clip, c.clip), mat3x3<f32>(a.world, b.world, c.world), normals,
    vec3<f32>(a.agree, b.agree, c.agree), mat3x3<f32>(a.was, b.was, c.was));
  let step = 2.0 / vec2<f32>(view.size);
  let place = at.xy * vec2<f32>(step.x, -step.y) + vec2<f32>(-1.0, 1.0);
  let part = shares(face, place);
  let point = face.world[0] * part.x + face.world[1] * part.y + face.world[2] * part.z;
  let round_ = normal_at(face, part);
  var before = point;
  if ((it.led & STANDS) == 0u) {
    before = put(things[it.thing].before, face.was[0] * part.x + face.was[1] * part.y + face.was[2] * part.z);
  }
  let moved = gone(at.xy, view.before * vec4<f32>(before, 1.0));
  let eye = normalize(view.eye - point);
  // By how much it turns from this pixel to those beside it, along the axes of the view.
  let axes = mat3x3<f32>(normalize(vec3<f32>(view.clip[0].x, view.clip[1].x, view.clip[2].x)),
    normalize(vec3<f32>(view.clip[0].y, view.clip[1].y, view.clip[2].y)), normalize(vec3<f32>(view.clip[0].w, view.clip[1].w, view.clip[2].w)));
  let beside = beside_pixel(vec2<u32>(at.xy));
  let part_x = shares(face, place + vec2<f32>(beside.x, 0.0));
  let part_y = shares(face, place + vec2<f32>(0.0, beside.y));
  let right = abs((normal_at(face, part_x) - round_) * axes);
  let up = abs((normal_at(face, part_y) - round_) * axes);
  let turns = max(right, up);
  var smooth_ = 1.0;
  if (it.tinted != 0u) {
    let left = tint_told(it, told_a) * part.x + tint_told(it, told_b) * part.y + tint_told(it, told_c) * part.z;
    plain.color *= left.rgb;
    plain.roughness *= left.a;
    smooth_ = left.a;
  }
  // What the picture that lies on it says of this place, if there is one.
  var worn = Dressed(plain, vec3<f32>(0.0, 0.0, 1.0), 1.0, 1.0);
  var normal = round_;
  if (is_dressed(plain.sides) && it.uv_step > 0.0) {
    let at_a = corner_laid(it, told_a);
    let at_b = corner_laid(it, told_b);
    let at_c = corner_laid(it, told_c);
    worn = dressed(plain, laid_at(mat3x2<f32>(at_a, at_b, at_c), part, part_x, part_y), vec2<u32>(at.xy));
    // Water stands in the bumps that it covers.
    worn.lean = normalize(vec3<f32>(worn.lean.xy * smooth_, worn.lean.z));
    let edge_b = turned(rows, b.own - a.own);
    let edge_c = turned(rows, c.own - a.own);
    if ((it.how & LAID_SO) != 0u) {
      var ways = mat3x3<f32>(a.way, b.way, c.way);
      if (borne_at == NOT_BORNE) {
        ways = mat3x3<f32>(way_laid(told_a), way_laid(told_b), way_laid(told_c));
      }
      ways = mat3x3<f32>(normalize(turned(rows, ways[0])), normalize(turned(rows, ways[1])), normalize(turned(rows, ways[2])));
      normal = leaning_so(round_, worn.lean, ways, face.normal, part, is_mirrored(round_, edge_b, edge_c, at_b - at_a, at_c - at_a));
    } else {
      normal = leaning(round_, worn.lean, edge_b, edge_c, at_b - at_a, at_c - at_a);
    }
  }
  let agree = clamp(dot(face.agree, part), 0.0, 1.0) * worn.agree;
  var matter = worn.matter;
  if (matter.grain > 0.0 && show == 0u) {
    // Sample on the same triangle on either side of the pixel. Screen
    // derivatives would mix unrelated surfaces at silhouettes.
    let fixed = matter.world > 0.0;
    let own = a.own * part.x + b.own * part.y + c.own * part.z;
    let u = select(b.own - a.own, b.world - a.world, fixed);
    let v = select(c.own - a.own, c.world - a.world, fixed);
    let dx = part_x.yz - part.yz;
    let dy = part_y.yz - part.yz;
    let width = max(length(u * dx.x + v * dx.y), length(u * dy.x + v * dy.y));
    let stone = stone_at(select(own, point, fixed) / matter.grain, width / matter.grain);
    let slope = select(turned(rows, stone.slope) / max(length(turned(rows, vec3<f32>(1.0, 0.0, 0.0))), 1e-6), stone.slope, fixed);
    normal = normalize(normal - matter.relief * (slope - normal * dot(slope, normal)));
    matter.color = min(vec3<f32>(1.0), matter.color * stone.tint);
    matter.roughness = clamp(matter.roughness + stone.roughness, 0.0, 1.0);
  }
  let told = surface_of(matter, normal, eye, max(turns.x, max(turns.y, turns.z)), agree);
  var sky = mix(view.below.rgb, view.above.rgb, 0.5 * agree * normal.y + 0.5);
  var mirrored = vec3<f32>(0.0);
  if ((view.flags & BOUNCED) != 0u) {
    let around = from_around(at.xy, point, round_, normal, reflect(-eye, normal), sky);
    sky = around.light;
    mirrored = around.mirrored;
  }
  // What stands in the way of the light comes last, when all that tells of the triangle is of no more use but where its corners are.
  let seen_as = own_of(face.world, point, part, it.rough);
  let slant = lit_by(normal, eye, view.sun.xyz, agree);
  var lit = vec2<f32>(1.0, 0.0);
  if (slant > 0.0 && (view.flags & BRIGHT) == 0u) {
    let deep = textureLoad(depth, vec2<u32>(at.xy), 0);
    var own_sun = seen_as;
    if (exact_sun()) {
      // Receiver bound belongs to its actual cluster, not mesh-wide MAX.
      // Keep the legacy lamp tolerance untouched.
      let thing = things[it.thing];
      let mesh = mesh_of(thing.mesh);
      let receiver_error = off_by(mesh.step, word(cluster_at(mesh, it.cluster) + 3u)) * thing.scale;
      let magnitude = max(1.0, max(length(point), max(length(face.world[0]), max(length(face.world[1]), length(face.world[2])))));
      own_sun.rough = receiver_error + 8.0 * 0.00000011920928955078125 * magnitude;
    }
    lit = vec2<f32>(sunshine(at.xy, deep, own_sun), select(0.0, 1.0, is_stirred(at.xy, deep)));
  }
  if (show == 4u) {
    return Told(vec4<f32>(sky / PI, 1.0), moved, lit);
  }
  if (show != 0u) {
    let told = select(chance(select(who, it.cluster * 31u + it.thing, show == 1u)) * (0.35 + 0.65 * slant * lit.x), normal * 0.5 + 0.5, show == 3u);
    return Told(vec4<f32>(decoded(told), 1.0), moved, lit);
  }
  var around_ = mirrored / PI;
  if ((view.flags & MIRRORS) != 0u && matter.roughness < GLOSSY) {
    // Where it sends the eye, as `glance.wgsl` works it out for the pixels that follow their way.
    var flat_ = normalize(cross(face.world[1] - face.world[0], face.world[2] - face.world[0]));
    var rounded = round_;
    if (dot(flat_, eye) < 0.0) {
      flat_ = -flat_;
      rounded = -rounded;
    }
    var goes = reflect(-eye, rounded);
    let below = dot(goes, flat_);
    if (below < 0.0) {
      goes -= 2.0 * below * flat_;
    }
    around_ = seen_in(at.xy, view.near / textureLoad(depth, vec2<u32>(at.xy), 0), matter.roughness, goes, around_);
  }
  var sum = reflected(told, view.sun.xyz, slant) * view.sunlight.rgb * slant * lit.x + (sky * told.ambient + around_ * told.shine) * worn.hollow + abs(matter.emission);
  var found = 0.0;
  if (lamp_count() > 0u) {
    let deep = textureLoad(depth, vec2<u32>(at.xy), 0);
    let by_chance = !EACH || !looks_for_all();
    // Another one for each pixel beside it, and for each of them one after the other as evenly as can be.
    let c = at.xy;
    let u = fract(52.9829189 * fract(vec3<f32>(dot(c, vec2<f32>(0.06711056, 0.00583715)), dot(c.yx + 31.0, vec2<f32>(0.06711056, 0.00583715)), dot(c + 57.0, vec2<f32>(0.00583715, 0.06711056))))
      + f32(view.count % 4096u) * vec3<f32>(0.6180339887, 0.7548776662, 0.5698402910));
    let side = f32(side_of_block());
    let guesses = guesses_at(vec2<u32>(clamp(at.xy / side + u.yz - 0.5, vec2<f32>(0.0), vec2<f32>((view.size - 1u) / side_of_block()))));
    var one = Looked(0.0, 0u, 0.0, 0.0, u.x);
    var by_lamps = vec3<f32>(0.0);
    // Where the shadows are looked for is where they were asked for: from how deep it is.
    let place = spot_at(at.xy, deep);
    let part = part_at(part_of(at.xy, deep));
    for (var w = 0u; w * 32u < lamp_count(); w++) {
      var bits = lamp_word(part + w);
      while (bits != 0u) {
        let k = w * 32u + countTrailingZeros(bits);
        bits &= bits - 1u;
        // Where it is comes first: the rest is only of use where it gets.
        let there = bitcast<vec4<f32>>(lamp_four(16u + 16u * k));
        let off = there.xyz - place;
        if (dot(off, off) >= there.w * there.w) {
          continue;
        }
        let lamp = lamp_of(k);
        let own = brought(lamp, place, normal, eye, agree);
        if (own.slant <= 0.0) {
          continue;
        }
        if ((lamp.flags & CASTS) == 0u || (view.flags & BRIGHT) != 0u) {
          sum += reflected(told, own.to, own.slant) * own.light;
          continue;
        }
        // What looks away from a lamp is in its own shadow.
        if (dot(seen_as.across, own.to) <= 0.0) {
          continue;
        }
        var guess = 0.0;
        if (by_chance) {
          guess = f32((lamp_word(guesses + (k >> 2u)) >> (8u * (k & 3u))) & 255u) / 255.0;
        } else if (EACH) {
          guess = lamplight(k, lamp, place - lamp.at, seen_as, pixel_at(deep));
        }
        if (guess > 0.0) {
          by_lamps += reflected(told, own.to, own.slant) * own.light * guess;
        }
        one = or_this(one, k, own.light, guess);
      }
    }
    if (one.all_ > 0.0) {
      var got = one.guess;
      if (by_chance) {
        let lamp = lamp_of(one.which);
        got = lamplight(one.which, lamp, place - lamp.at, seen_as, pixel_at(deep));
        if (got != one.guess) {
          let own = brought(lamp, place, normal, eye, agree);
          by_lamps += reflected(told, own.to, own.slant) * own.light * ((got - one.guess) * one.all_ / one.own);
        }
      }
      found = told_as(one.which, got);
    }
    sum += by_lamps;
  }
  return Told(vec4<f32>(past_fog(sum, view.near / textureLoad(depth, vec2<u32>(at.xy), 0)), found), moved, lit);
}
