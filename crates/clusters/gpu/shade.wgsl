// The light of each pixel, from who is seen there.

@group(1) @binding(0) var<storage, read> drawn: array<Drawn>;
@group(1) @binding(1) var seen: texture_2d<u32>;
@group(1) @binding(2) var<storage, read> table: array<vec2<f32>>;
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
  spare: vec2<u32>,
  many: array<u32, 12>,
  wanted: array<u32, 1536>,
  stirred: array<u32, 1536>,
  fresh: array<u32, 1536>,
  held: array<u32, 49152>,
}
@group(1) @binding(5) var<storage, read> book: Book;
@group(1) @binding(6) var<storage, read> atlas: array<u32>;
@group(1) @binding(7) var depth: texture_depth_2d;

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
fn row_of(start: u32, heights: vec4<f32>, weight: vec4<f32>, slack: f32) -> vec3<f32> {
  let above = vec4<f32>(high_of(atlas[start]), high_of(atlas[start + 1u]), high_of(atlas[start + 2u]), high_of(atlas[start + 3u])) - heights;
  let dark = select(vec4<f32>(0.0), weight, above > vec4<f32>(slack));
  return vec3<f32>(dot(weight - dark, vec4<f32>(1.0)), dot(dark, vec4<f32>(1.0)), dot(dark, above));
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
  if (book.anew == 1u || any(page < vec2<i32>(0)) || any(page >= vec2<i32>(i32(ACROSS)))) {
    return true;
  }
  return (book.stirred[word_of(level, vec2<u32>(page))] & bit_of(vec2<u32>(page))) != 0u;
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
    return Told(vec4<f32>(view.behind.rgb, 1.0), gone(at.xy, view.before * vec4<f32>(way_of(at.xy), 0.0)), vec2<f32>(1.0, 0.0));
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
  if (view.show != 0u) {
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
  let sky = mix(view.below.rgb, view.above.rgb, 0.5 * agree * normal.y + 0.5);
  let sum = reflected(told, view.sun.xyz, light) * view.sunlight.rgb * light + sky * told.ambient + matter.emission;
  return Told(vec4<f32>(sum, 1.0), moved, lit);
}
