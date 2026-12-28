// What every program knows: the view, what stands in it, and how a surface that was cut into clusters is read. The numbers are
// those of `docs/virtual-geometry.md`.

struct View {
  // From the world to the screen: x and y in [-w, w], z = near, w = how far ahead. Then the same for the frame before.
  clip: mat4x4<f32>,
  before: mat4x4<f32>,
  eye: vec3<f32>,
  // How many times a pixel an error of 1 at a distance of 1 is: what is drawn is never more than one off.
  focal: f32,
  size: vec2<u32>,
  near: f32,
  things: u32,
  // Of the bits, 1: what the frame before hid is looked at last, behind what is drawn. 2: triangles are looked at one by one.
  // 4: it does not matter how anything is lit. 8: other things stand there than in the frame before. 16: nothing casts a shadow.
  // 32: what was seen in the frames before is seen still. 64: there was a frame before, of the same. 128: light goes on. 256: every pixel says
  // which pages of pictures it looks at. 512: smooth surfaces show what is around them.
  flags: u32,
  show: u32,
  // How large the screen is that the picture is told to: `size` is what is drawn.
  outer: vec2<u32>,
  // Where the sun is, and what falls from it; what comes from above and from below; what is behind all.
  sun: vec4<f32>,
  sunlight: vec4<f32>,
  above: vec4<f32>,
  below: vec4<f32>,
  behind: vec4<f32>,
  // By how many pixels all is put aside in this frame, and was in the one before: both matrices have it in them.
  aside: vec4<f32>,
  // What is behind all surfaces: 0, `behind` and nothing else; 1, a slope of colours from the horizon up and down; 2, the light of the
  // sun scattered by the air. What is between them and the eye: 0, nothing; 1, a fog that begins somewhere and is whole somewhere; 2, one
  // that thickens with the square of the distance. By which curve light becomes the colours of a screen, and how much brighter first.
  sky: u32,
  fog: u32,
  tone: u32,
  exposure: f32,
  // The light at the zenith, or the way to the sun and how bright it is; at the horizon, or what the air scatters by its molecules; from
  // the ground, or what it scatters by its haze.
  zenith: vec4<f32>,
  horizon: vec4<f32>,
  ground: vec4<f32>,
  // The colour of the fog, and where it begins or how dense it is; and where it is whole. Then how much finer the pictures on surfaces are
  // looked at than a pixel is wide, as a share of it: as fine as there is room for their pages.
  // And in how many parts the world is told that light meets, and which one comes in this frame.
  mist: vec4<f32>,
  limits: vec4<f32>,
  // The light that goes on is looked for in tiles of so many pixels on each side, so many across and down; and which frame this is.
  tiles: vec2<u32>,
  tile: u32,
  count: u32,
}

// A thing in the world: the rows that put it there, now and in the frame before; what it is, how much larger it makes things,
// and what it is made of; and, if it bends, where its bones are told among the things, behind all that stand there.
struct Thing {
  now: mat3x4<f32>,
  before: mat3x4<f32>,
  mesh: u32,
  scale: f32,
  matter: u32,
  bones: u32,
}

@group(0) @binding(0) var<uniform> view: View;
// All surfaces, one after the other, after a table that says of each what is asked most often, on four lines: where its nodes begin, its clusters
// and their geometry, and how long a step of its grid is; how long one of its pictures is, if any lies on it, how far its coarsest clusters are
// off, and whether it is closed; and the box around it. A line has four words, that a graphics processor reads in the time of one: whatever is
// read together lies on one.
@group(0) @binding(1) var<storage, read> words: array<vec4<u32>>;
@group(0) @binding(2) var<storage, read> things: array<Thing>;

const FAST = 1u;
const FINE = 2u;
const BARE = 4u;
const ANEW = 8u;
const BRIGHT = 16u;
const STEADY = 32u;
const KNOWN = 64u;
const BOUNCED = 128u;
const WHOLE = 256u;
const MIRRORS = 512u;

// Whether a program knows of pictures: a drawing that has no room for any has programs that were made without. What a program could have to do takes
// its time on some graphics processors, whether it ever has to or not.
override PICTURES: bool = true;

fn word(at: u32) -> u32 {
  return words[at >> 2u][at & 3u];
}
// Four words that begin on a line, and the first three of them as what they are of a place.
fn line(at: u32) -> vec4<u32> {
  return words[at >> 2u];
}
fn triple(at: u32) -> vec3<f32> {
  return bitcast<vec3<f32>>(words[at >> 2u].xyz);
}

struct Mesh {
  nodes: u32,
  clusters: u32,
  geometry: u32,
  step: f32,
  uv_step: f32,
  center: vec3<f32>,
  half: vec3<f32>,
  // As an error is told: how far the places of any of its clusters are off at the most.
  rough: u32,
  // Whether it has an inside, that nobody sees.
  closed: bool,
}
fn mesh_of(k: u32) -> Mesh {
  let a = words[4u * k];
  let b = words[4u * k + 1u];
  return Mesh(a.x, a.y, a.z, bitcast<f32>(a.w), bitcast<f32>(b.x), triple(16u * k + 8u), triple(16u * k + 12u), b.y, b.z == 1u);
}
// Where it is told of a cluster what is known of it, on five lines: the middle of its box, and how far it is off; half of the box, and where its
// geometry begins; the ball that it is judged from; how it is told, which way it looks, what it is made of with more that is packed beside it,
// and which leaf has it; and where it is in its picture, and on how many bones it hangs.
fn cluster_at(mesh: Mesh, k: u32) -> u32 {
  return mesh.clusters + 20u * k;
}
// How far places are off, of the two errors that a word tells.
fn off_by(step: f32, told: u32) -> f32 {
  let most = told & 0xffffu;
  return select(select(bitcast<f32>((most + 256000u) << 12u) * step, 1e30, most == 0xffffu), 0.0, most == 0u);
}

// Where a pixel looks, as far as one metre ahead.
fn way_of(pixel: vec2<f32>) -> vec3<f32> {
  let z = vec3<f32>(view.clip[0].w, view.clip[1].w, view.clip[2].w);
  let aside = view.aside.xy * vec2<f32>(2.0, -2.0) / vec2<f32>(view.size);
  let x = vec3<f32>(view.clip[0].x, view.clip[1].x, view.clip[2].x) - z * aside.x;
  let y = vec3<f32>(view.clip[0].y, view.clip[1].y, view.clip[2].y) - z * aside.y;
  let at = ((pixel - view.aside.xy) / vec2<f32>(view.size) * 2.0 - 1.0) * vec2<f32>(1.0, -1.0);
  return x * (at.x / dot(x, x)) + y * (at.y / dot(y, y)) + z;
}

fn put(rows: mat3x4<f32>, p: vec3<f32>) -> vec3<f32> {
  return vec4<f32>(p, 1.0) * rows;
}
fn turned(rows: mat3x4<f32>, v: vec3<f32>) -> vec3<f32> {
  return vec4<f32>(v, 0.0) * rows;
}

// Whether it is told which way a cluster's picture goes at each vertex; and whether it bends.
const LAID_SO = 1u << 30u;
const BENT = 1u << 31u;
// A cluster that is drawn: the corner of its box, in steps of the grid, and in how many bits it is told; where its vertices begin and its
// corners, of which thing it is, and which cluster of its surface; how long a step of the grid is, and one of its picture, if any lies on it, and
// where in that it begins; and, in metres, how far any cluster of that surface may be off, which of all matters it is made of, and by how
// many of its vertices a triangle is named, with the bits that follow. All that a pixel asks of it, so that nothing else is to be read for that.
struct Drawn {
  low: vec3<f32>,
  how: u32,
  at: u32,
  corners: u32,
  thing: u32,
  cluster: u32,
  step: f32,
  uv_step: f32,
  uv_low: vec2<i32>,
  rough: f32,
  matter: u32,
  led: u32,
  // Between which two lies what is over its matter, if that is told of its vertices.
  tinted: u32,
}
// Whether each triangle of it is seen as it is, flat; and whether the thing stands where it stood in the frame before.
const FACETED = 1u << 31u;
const STANDS = 1u << 30u;
fn opened(mesh: Mesh, thing: u32, k: u32) -> Drawn {
  let at = cluster_at(mesh, k);
  let half = line(at + 4u);
  let told = line(at + 12u);
  let more = line(at + 16u);
  let own = things[thing];
  // The box was let out by next to nothing: its corner is the whole number that is nearest.
  let low = round((triple(at) - bitcast<vec3<f32>>(half.xyz)) / mesh.step);
  let first = mesh.geometry + half.w;
  let stands = own.bones == 0u && all(own.now[0] == own.before[0]) && all(own.now[1] == own.before[1]) && all(own.now[2] == own.before[2]);
  return Drawn(low, told.x, first, first + 4u * lines_of(told.x), thing, k, mesh.step, mesh.uv_step * f32(1u << ((told.z >> 21u) & 15u)),
    bitcast<vec2<i32>>(more.xy), off_by(mesh.step, mesh.rough) * own.scale, own.matter + (told.z & 0xffffu),
    (vertices_of(told.x) - (told.z >> 25u)) | (more.z & FACETED) | select(0u, STANDS, stands), more.w);
}
fn triangles_of(how: u32) -> u32 {
  return (how & 127u) + 1u;
}
fn vertices_of(how: u32) -> u32 {
  return ((how >> 7u) & 127u) + 1u;
}
// Two vertices of a cluster lie on a line; or one, if there is more to tell of them; and one takes two lines where its place takes more than 48 bits.
fn bits_of_place(how: u32) -> vec3<u32> {
  return (vec3<u32>(how) >> vec3<u32>(14u, 19u, 24u)) & vec3<u32>(31u);
}
fn is_long(how: u32) -> bool {
  return ((how >> 29u) & 1u) != 0u;
}
fn is_longer(bits: vec3<u32>) -> bool {
  return bits.x + bits.y + bits.z > 48u;
}
fn lines_of(how: u32) -> u32 {
  let many = vertices_of(how);
  return select((many + 1u) >> 1u, select(many, 2u * many, is_longer(bits_of_place(how))), is_long(how));
}
// Which vertices are the corners of a triangle.
fn corners_of(it: Drawn, triangle: u32) -> vec3<u32> {
  return (vec3<u32>(word(it.corners + triangle)) >> vec3<u32>(0u, 8u, 16u)) & vec3<u32>(255u);
}
// Which one comes so far on in the order in which eight that follow one another lie close together.
fn by_eight(it: Drawn, k: u32) -> u32 {
  return word(it.corners + k) >> 24u;
}
// `many` bits of a number of 64, from `at` on.
fn some(low: u32, high: u32, at: u32, many: u32) -> u32 {
  let lower = select(low >> (at & 31u), 0u, at >= 32u);
  let upper = select(select(0u, high << ((32u - at) & 31u), at > 0u), high >> (at & 31u), at >= 32u);
  return (lower | upper) & ((1u << many) - 1u);
}
// What is told of a vertex. Where it is, in steps of the grid: that is a whole number, the same for all clusters that have it, so that they meet. Then
// how it is lit, as `unfolded` has it, and how far the bumps agree there that are too small to be drawn; where it is in its picture, in steps from
// where that of its cluster begins, and which way it goes there.
struct Vertex {
  place: vec3<f32>,
  look: u32,
  agree: f32,
  laid: vec2<u32>,
  turn: u32,
}
fn vertex_told(it: Drawn, vertex: u32) -> Vertex {
  let bits = bits_of_place(it.how);
  var low = 0u;
  var high = 0u;
  var own = Vertex(vec3<f32>(0.0), 0u, 0.0, vec2<u32>(0u), 0u);
  if (is_long(it.how)) {
    let longer = is_longer(bits);
    let at = (it.at >> 2u) + select(vertex, 2u * vertex, longer);
    let told = words[at];
    low = told.x;
    high = told.y & 0xffffu;
    if (longer) {
      high |= words[at + 1u].x << 16u;
    }
    own.look = told.z;
    own.agree = f32(told.w >> 24u) / 255.0;
    own.laid = vec2<u32>((told.z >> 22u) | ((told.w & 127u) << 10u), (told.w >> 7u) & 0x1ffffu);
    own.turn = told.y >> 16u;
  } else {
    let two = words[(it.at >> 2u) + (vertex >> 1u)];
    let told = select(two.xy, two.zw, (vertex & 1u) != 0u);
    low = told.x;
    high = told.y & 3u;
    own.look = told.y >> 2u;
    own.agree = f32(told.y >> 24u) / 255.0;
  }
  own.place = it.low + vec3<f32>(vec3<u32>(some(low, high, 0u, bits.x), some(low, high, bits.x, bits.y), some(low, high, bits.x + bits.y, bits.z)));
  return own;
}
// What lies over the matter at a vertex, told in the place of which way a picture goes: how much is left of its colour, and of its roughness. It is how far
// from the one to the other of the two that those of its cluster lie between, all by their roots.
fn limit_of(told: u32) -> vec4<f32> {
  return vec4<f32>((vec4<u32>(told) >> vec4<u32>(0u, 5u, 9u, 13u)) & vec4<u32>(31u, 15u, 15u, 7u)) / vec4<f32>(31.0, 15.0, 15.0, 7.0);
}
fn tint_told(it: Drawn, own: Vertex) -> vec4<f32> {
  let far = vec4<f32>((vec4<u32>(own.turn) >> vec4<u32>(0u, 5u, 10u, 13u)) & vec4<u32>(31u, 31u, 7u, 7u)) / vec4<f32>(31.0, 31.0, 7.0, 7.0);
  let t = mix(limit_of(it.tinted), limit_of(it.tinted >> 16u), far);
  return t * t;
}
fn least_rough(it: Drawn) -> f32 {
  let left = limit_of(it.tinted).a;
  return select(1.0, left * left, it.tinted != 0u);
}
// About how much of its colour is left all over a cluster.
fn tint_of(it: Drawn) -> vec3<f32> {
  let low = limit_of(it.tinted).rgb;
  let high = limit_of(it.tinted >> 16u).rgb;
  return select(vec3<f32>(1.0), 0.5 * (low * low + high * high), it.tinted != 0u);
}
fn place_of(it: Drawn, vertex: u32) -> vec3<f32> {
  return vertex_told(it, vertex).place;
}
// Where it is told what carries the vertices of a cluster that bends: a line for each, four bones and how much of it each of them carries. After them
// come the boxes of what each bone carries, on two lines for each.
fn skins_of(it: Drawn) -> u32 {
  return it.corners + ((triangles_of(it.how) + 3u) & ~3u);
}

// Bones are told as things are: where each carries what is at rest, in steps of the grid of its surface, now and in the frame before. Before
// the first of them it is told where all is that they carry: a ball around it in the world, and the middle of a box and half of it along
// the axes of the surface.
fn bone(k: u32, then_: bool) -> mat3x4<f32> {
  if (then_) {
    return things[k].before;
  }
  return things[k].now;
}
// What all bones of a vertex do with it together. Of most vertices the first one carries all.
fn carrying(it: Drawn, vertex: u32, base: u32, then_: bool) -> mat3x4<f32> {
  let told = line(skins_of(it) + 4u * vertex);
  let share = unpack4x8unorm(told.z);
  var rows = bone(base + 1u + (told.x & 0xffffu), then_);
  if (share.y > 0.0) {
    rows = rows * share.x + bone(base + 1u + (told.x >> 16u), then_) * share.y;
    if (share.z > 0.0) {
      rows += bone(base + 1u + (told.y & 0xffffu), then_) * share.z;
      if (share.w > 0.0) {
        rows += bone(base + 1u + (told.y >> 16u), then_) * share.w;
      }
    }
  }
  return rows;
}
// What a normal becomes where places become this: it goes with the planes that it is across, not with the ways along them.
fn across_of(rows: mat3x4<f32>) -> mat3x3<f32> {
  let x = vec3<f32>(rows[0].x, rows[1].x, rows[2].x);
  let y = vec3<f32>(rows[0].y, rows[1].y, rows[2].y);
  let z = vec3<f32>(rows[0].z, rows[1].z, rows[2].z);
  return mat3x3<f32>(cross(y, z), cross(z, x), cross(x, y));
}
// Whether a program knows of what bends: a drawing that has nothing of it has programs that were made without.
override BENDS: bool = true;
// Which bones a cluster hangs on: none, if it does not bend, or if nobody says where they are.
fn bones_of(it: Drawn) -> u32 {
  if (!BENDS || (it.how & BENT) == 0u) {
    return 0u;
  }
  return things[it.thing].bones;
}
// Where a vertex is in steps of the grid, as its bones have it.
fn carried(it: Drawn, vertex: u32) -> vec3<f32> {
  let place = place_of(it, vertex);
  let base = bones_of(it);
  if (base == 0u) {
    return place;
  }
  return vec4<f32>(place, 1.0) * carrying(it, vertex, base, false);
}

// A box along the axes of a surface.
struct Box {
  center: vec3<f32>,
  half: vec3<f32>,
}
// Where all of a thing is, and where a cluster of it is: within all that the boxes become that each bone carries.
fn box_of(thing: u32, mesh: Mesh, then_: bool) -> Box {
  let base = things[thing].bones;
  if (base == 0u) {
    return Box(mesh.center, mesh.half);
  }
  let told = bone(base, then_);
  return Box(told[1].xyz, told[2].xyz);
}
fn box_of_cluster(it: Drawn, mesh: Mesh, at: u32, then_: bool) -> Box {
  let base = bones_of(it);
  if (base == 0u) {
    return Box(triple(at), triple(at + 4u));
  }
  let first = skins_of(it) + 4u * vertices_of(it.how);
  var low = vec3<f32>(1e30);
  var high = vec3<f32>(-1e30);
  for (var k = 0u; k < (word(at + 18u) & 0xffffu); k++) {
    let own = line(first + 8u * k);
    let half = triple(first + 8u * k + 4u);
    let rows = bone(base + 1u + own.w, then_);
    let center = vec4<f32>(bitcast<vec3<f32>>(own.xyz), mesh.step) * rows;
    let wide = vec3<f32>(dot(abs(rows[0].xyz), half), dot(abs(rows[1].xyz), half), dot(abs(rows[2].xyz), half)) + 0.01 * mesh.step;
    low = min(low, center - wide);
    high = max(high, center + wide);
  }
  return Box(0.5 * (low + high), 0.5 * (high - low));
}
// A vertex of a cluster as its bones have it: where it is now and where it was in the frame before, in steps of the grid; and the way out there, as
// long as it may be.
struct Hung {
  spot: vec3<f32>,
  was: vec3<f32>,
  out: vec3<f32>,
}
fn hung(it: Drawn, vertex: u32, base: u32) -> Hung {
  let own = vertex_told(it, vertex);
  let out = unfolded(own.look);
  if (base == 0u) {
    return Hung(own.place, own.place, out);
  }
  let now_ = carrying(it, vertex, base, false);
  return Hung(vec4<f32>(own.place, 1.0) * now_, vec4<f32>(own.place, 1.0) * carrying(it, vertex, base, true), across_of(now_) * out);
}
// The ball that it is judged by how far something is: its own, that is told at `at`; or, of what bends, that around all of it, so that
// all that meets is judged alike.
fn ball_of(thing: u32, at: u32) -> vec4<f32> {
  let base = things[thing].bones;
  if (base != 0u) {
    return things[base].now[0];
  }
  let own = bitcast<vec4<f32>>(line(at));
  return vec4<f32>(put(things[thing].now, own.xyz), own.w * things[thing].scale);
}
fn unfolded(code: u32) -> vec3<f32> {
  let p = vec2<f32>(vec2<u32>(code, code >> 11u) & vec2<u32>(2047u)) / 1023.0 - 1.0;
  let z = 1.0 - abs(p.x) - abs(p.y);
  let over = max(-z, 0.0);
  return normalize(vec3<f32>(p + select(vec2<f32>(over), vec2<f32>(-over), p >= vec2<f32>(0.0)), z));
}

// A way in one word, on an unfolded diamond; and three numbers in one and a half.
fn folded(n: vec3<f32>) -> u32 {
  let p = n.xy / (abs(n.x) + abs(n.y) + abs(n.z));
  let q = select(p, (1.0 - abs(p.yx)) * select(vec2<f32>(-1.0), vec2<f32>(1.0), p >= vec2<f32>(0.0)), n.z < 0.0);
  return pack2x16snorm(q);
}
fn opened_out(told: u32) -> vec3<f32> {
  let p = unpack2x16snorm(told);
  let z = 1.0 - abs(p.x) - abs(p.y);
  let over = max(-z, 0.0);
  return normalize(vec3<f32>(p + select(vec2<f32>(over), vec2<f32>(-over), p >= vec2<f32>(0.0)), z));
}

// How large a pixel is at a place, in metres for each metre that it is away.
fn pixel_wide() -> f32 {
  let tall = length(vec3<f32>(view.clip[0].y, view.clip[1].y, view.clip[2].y));
  return 2.0 / (tall * f32(view.size.y));
}
// Of the two by two pixels that one way of a reflection stands for, the one that it leaves from: each in its turn, if a view is steady.
// A block follows its way in every other frame: the turn goes on by one in two frames, so that each block comes to all four of its pixels.
fn turn_in_block() -> vec2<u32> {
  let turn = view.count >> 1u;
  return vec2<u32>(((turn + 1u) >> 1u) & 1u, turn & 1u) * u32((view.flags & STEADY) != 0u);
}
// Rougher than this, what a surface sends the eye from around is blurred enough that what is known for a tile will do.
const GLOSSY = 0.25;
// How much what came back along a way stands for a pixel: `apart` is how far that way is from the one that the surface of the pixel
// sends the eye along, and `nearest` how far the nearest of the ways around the pixel is. All of it if it is no farther than `AS_ONE`
// and three times the nearest, nothing at twice that. It is the ways themselves that say how the surface turns there. On a flat face
// one of them goes as the pixel does, and a face that meets it, be it turned by two degrees only, has no say in what it shows, however
// near it is and however far from the eye. On a round one they turn evenly: of the four around a pixel the farthest is never more than
// two and a quarter times as far as the nearest, and all count. On a face that is smaller than two pixels, which may have none of
// its own, the nearest stand in, but no farther than `AS_NEAR` allows: beyond that they are of a face that is turned elsewhere, as
// beside an edge that is one pixel thin, and what is known for the tile is nearer the truth than what that face shows.
fn stands_for(apart: f32, nearest: f32) -> f32 {
  return clamp(2.0 - apart / (AS_ONE + min(3.0 * nearest, AS_NEAR)), 0.0, 1.0);
}
// As the length of what is between two ways that are one long: a little more than half a degree; and five degrees, so that nothing
// counts that is more than eleven away.
const AS_ONE = 0.01;
const AS_NEAR = 0.09;
// Less than this of it, and a way stands for nothing of a pixel.
const AT_ALL = 0.05;

// Light as a screen is told of it.
fn encoded(light: vec3<f32>) -> vec3<f32> {
  let v = clamp(light, vec3<f32>(0.0), vec3<f32>(1.0));
  return select(1.055 * pow(v, vec3<f32>(1.0 / 2.4)) - 0.055, v * 12.92, v <= vec3<f32>(0.0031308));
}
fn decoded(told: vec3<f32>) -> vec3<f32> {
  return select(pow((told + 0.055) / 1.055, vec3<f32>(2.4)), told / 12.92, told <= vec3<f32>(0.04045));
}
