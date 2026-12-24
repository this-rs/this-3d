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
  flags: u32,
  show: u32,
  spare: vec2<f32>,
  // Where the sun is, and what falls from it; what comes from above and from below; what is behind all.
  sun: vec4<f32>,
  sunlight: vec4<f32>,
  above: vec4<f32>,
  below: vec4<f32>,
  behind: vec4<f32>,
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
// All surfaces, one after the other, after a table that says where each begins.
@group(0) @binding(1) var<storage, read> words: array<u32>;
@group(0) @binding(2) var<storage, read> things: array<Thing>;

const FAST = 1u;
const FINE = 2u;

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
}
fn mesh_of(k: u32) -> Mesh {
  let at = words[k];
  return Mesh(at + words[at + 2u], at + words[at + 4u], at + words[at + 6u], number(at + 8u), number(at + 10u),
    triple(at + 16u), triple(at + 20u));
}

fn put(rows: mat3x4<f32>, p: vec3<f32>) -> vec3<f32> {
  return vec4<f32>(p, 1.0) * rows;
}
fn turned(rows: mat3x4<f32>, v: vec3<f32>) -> vec3<f32> {
  return vec4<f32>(v, 0.0) * rows;
}

// How a cluster is told: where its corners, its places and its looks are, and in how many bits.
struct Cluster {
  low: vec3<f32>,
  step: f32,
  triangles: u32,
  vertices: u32,
  bits: vec3<u32>,
  long: u32,
  corners: u32,
  places: u32,
  looks: u32,
}
fn cluster_of(mesh: Mesh, k: u32) -> Cluster {
  let at = mesh.clusters + 16u * k;
  let told = words[at + 12u];
  let triangles = (told & 127u) + 1u;
  let vertices = ((told >> 7u) & 127u) + 1u;
  let long = (told >> 29u) & 1u;
  let corners = mesh.geometry + words[at + 7u] + select(0u, 2u, mesh.uv_step > 0.0);
  let places = corners + (3u * triangles + 3u) / 4u;
  // The box was let out by next to nothing: its corner is the whole number that is nearest.
  let low = round((triple(at) - triple(at + 4u)) / mesh.step);
  return Cluster(low, mesh.step, triangles, vertices, (vec3<u32>(told) >> vec3<u32>(14u, 19u, 24u)) & vec3<u32>(31u), long,
    corners, places, places + (vertices << long));
}
fn corner_of(it: Cluster, triangle: u32, k: u32) -> u32 {
  let byte = 3u * triangle + k;
  return (words[it.corners + byte / 4u] >> (8u * (byte % 4u))) & 255u;
}
// `many` bits of a number of 64, from `at` on.
fn some(low: u32, high: u32, at: u32, many: u32) -> u32 {
  let lower = select(low >> (at & 31u), 0u, at >= 32u);
  let upper = select(select(0u, high << ((32u - at) & 31u), at > 0u), high >> (at & 31u), at >= 32u);
  return (lower | upper) & ((1u << many) - 1u);
}
fn place_of(it: Cluster, vertex: u32) -> vec3<f32> {
  let at = it.places + (vertex << it.long);
  let low = words[at];
  var high = 0u;
  if (it.long == 1u) {
    high = words[at + 1u];
  }
  let whole = vec3<u32>(some(low, high, 0u, it.bits.x), some(low, high, it.bits.x, it.bits.y),
    some(low, high, it.bits.x + it.bits.y, it.bits.z));
  return (it.low + vec3<f32>(whole)) * it.step;
}
fn unfolded(code: u32) -> vec3<f32> {
  let p = vec2<f32>(vec2<u32>(code, code >> 11u) & vec2<u32>(2047u)) / 1023.0 - 1.0;
  let z = 1.0 - abs(p.x) - abs(p.y);
  let over = max(-z, 0.0);
  return normalize(vec3<f32>(p + select(vec2<f32>(over), vec2<f32>(-over), p >= vec2<f32>(0.0)), z));
}
