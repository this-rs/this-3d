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
  // which pages of pictures it looks at.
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
// and what it is made of.
struct Thing {
  now: mat3x4<f32>,
  before: mat3x4<f32>,
  mesh: u32,
  scale: f32,
  matter: u32,
  spare: u32,
}

@group(0) @binding(0) var<uniform> view: View;
// All surfaces, one after the other, after a table that says where each begins, and how far its coarsest clusters are off.
@group(0) @binding(1) var<storage, read> words: array<u32>;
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

// Whether a program knows of pictures: a drawing that has no room for any has programs that were made without. What a program could have to do takes
// its time on some graphics processors, whether it ever has to or not.
override PICTURES: bool = true;

fn number(at: u32) -> f32 {
  return bitcast<f32>(words[at]);
}
fn triple(at: u32) -> vec3<f32> {
  return vec3<f32>(number(at), number(at + 1u), number(at + 2u));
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
  let at = words[2u * k];
  return Mesh(at + words[at + 2u], at + words[at + 4u], at + words[at + 6u], number(at + 8u), number(at + 10u),
    triple(at + 16u), triple(at + 20u), words[2u * k + 1u], words[at + 23u] == 1u);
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

// A cluster that is drawn: the corner of its box, in steps of the grid; in how many bits it is told, and where its corners and
// its places are; of which thing it is, and which cluster of its surface.
struct Drawn {
  low: vec3<f32>,
  how: u32,
  corners: u32,
  places: u32,
  thing: u32,
  cluster: u32,
}
fn opened(mesh: Mesh, thing: u32, k: u32) -> Drawn {
  let at = mesh.clusters + 16u * k;
  let how = words[at + 12u];
  let corners = mesh.geometry + words[at + 7u] + select(0u, 2u, mesh.uv_step > 0.0);
  // The box was let out by next to nothing: its corner is the whole number that is nearest.
  let low = round((triple(at) - triple(at + 4u)) / mesh.step);
  return Drawn(low, how, corners, corners + (3u * triangles_of(how) + 3u) / 4u, thing, k);
}
fn triangles_of(how: u32) -> u32 {
  return (how & 127u) + 1u;
}
fn vertices_of(how: u32) -> u32 {
  return ((how >> 7u) & 127u) + 1u;
}
fn corner_of(it: Drawn, triangle: u32, k: u32) -> u32 {
  let byte = 3u * triangle + k;
  return (words[it.corners + byte / 4u] >> (8u * (byte % 4u))) & 255u;
}
// `many` bits of a number of 64, from `at` on.
fn some(low: u32, high: u32, at: u32, many: u32) -> u32 {
  let lower = select(low >> (at & 31u), 0u, at >= 32u);
  let upper = select(select(0u, high << ((32u - at) & 31u), at > 0u), high >> (at & 31u), at >= 32u);
  return (lower | upper) & ((1u << many) - 1u);
}
// Where a vertex is, in steps of the grid. That is a whole number, the same for all clusters that have it: they meet.
fn place_of(it: Drawn, vertex: u32) -> vec3<f32> {
  let long = (it.how >> 29u) & 1u;
  let bits = (vec3<u32>(it.how) >> vec3<u32>(14u, 19u, 24u)) & vec3<u32>(31u);
  let at = it.places + (vertex << long);
  let low = words[at];
  if (long == 0u) {
    let mask = (vec3<u32>(1u) << bits) - 1u;
    return it.low + vec3<f32>((vec3<u32>(low) >> vec3<u32>(0u, bits.x, (bits.x + bits.y) & 31u)) & mask);
  }
  let high = words[at + 1u];
  return it.low + vec3<f32>(vec3<u32>(some(low, high, 0u, bits.x), some(low, high, bits.x, bits.y), some(low, high, bits.x + bits.y, bits.z)));
}
fn looks_of(it: Drawn) -> u32 {
  return it.places + (vertices_of(it.how) << ((it.how >> 29u) & 1u));
}
fn unfolded(code: u32) -> vec3<f32> {
  let p = vec2<f32>(vec2<u32>(code, code >> 11u) & vec2<u32>(2047u)) / 1023.0 - 1.0;
  let z = 1.0 - abs(p.x) - abs(p.y);
  let over = max(-z, 0.0);
  return normalize(vec3<f32>(p + select(vec2<f32>(over), vec2<f32>(-over), p >= vec2<f32>(0.0)), z));
}

// Light as a screen is told of it.
fn encoded(light: vec3<f32>) -> vec3<f32> {
  let v = clamp(light, vec3<f32>(0.0), vec3<f32>(1.0));
  return select(1.055 * pow(v, vec3<f32>(1.0 / 2.4)) - 0.055, v * 12.92, v <= vec3<f32>(0.0031308));
}
fn decoded(told: vec3<f32>) -> vec3<f32> {
  return select(pow((told + 0.055) / 1.055, vec3<f32>(2.4)), told / 12.92, told <= vec3<f32>(0.04045));
}
