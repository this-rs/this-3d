// Living skins, made anew at each image: what its expressions add to a face, then its bones; and the hairs that grow on it, each following its triangle. A face has a hundred
// thousand points and its hair a million and a half: this is work for the graphics card. Two entry points, `skin` and `hairs`, that share their first bindings.

// (`lives`: whether it goes with the flesh of a body: 1, what is worn on it, as far as the file says; 2, its skin, and what is worn close.)
struct Counts { points: u32, shapes: u32, each: u32, lives: u32 }
@group(0) @binding(0) var<uniform> counts: Counts;
// Twelve numbers for a point: its place, its normal, its colour, its place on the picture (for a hair: the way it goes, folded in an octahedron).
@group(0) @binding(1) var<storage, read> source: array<f32>;
@group(0) @binding(2) var<storage, read_write> made: array<f32>;
// A skin: four bones and their shares, two in a word; then, if it lives, the three points of the body that each goes with and its shares (`live::link`), two to an entry;
// then, of what is worn, how far each goes with them (`_HELD`), four to an entry.
// Hairs: the three points of the triangle of each.
@group(0) @binding(3) var<storage, read> links: array<vec4u>;
// A skin: three rows for each bone. Hairs: the skin at rest, then made anew.
@group(0) @binding(4) var<storage, read> palette: array<vec4f>;
@group(0) @binding(5) var<storage, read> firsts: array<u32>;
// Which shape, then the place (in millimetres) and the normal it adds, in half precision.
@group(0) @binding(6) var<storage, read> entries: array<vec4u>;
// How much there is of each shape; then, if it lives, of each point of the body how far it has gone before its bones have it (`Live::moved`, the first three), and how it stands
// once they do (`Live::held`): where it was, where it is, and its turn.
@group(0) @binding(7) var<storage, read> shares: array<f32>;

const WIDE = 12u;

fn told(i: u32, k: u32) -> vec3f { let o = counts.shapes + i * 13u + k; return vec3f(shares[o], shares[o + 1u], shares[o + 2u]); }
fn turned(i: u32) -> vec4f { return vec4f(told(i, 9u), shares[counts.shapes + i * 13u + 12u]); }
fn rotated(q: vec4f, v: vec3f) -> vec3f { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
// (A turn and the same one said the other way round are one.)
fn beside(q: vec4f, to: vec4f) -> vec4f { return select(q, -q, dot(q, to) < 0.0); }
fn three(i: u32) -> vec3f { return vec3f(source[i], source[i + 1u], source[i + 2u]); }

@compute @workgroup_size(64) fn skin(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= counts.points) { return; }
  var p = three(i * WIDE); var n = three(i * WIDE + 3u);
  if (counts.shapes > 0u) {
    for (var k = firsts[i]; k < firsts[i + 1u]; k++) {
      let e = entries[k]; let w = shares[e.x];
      if (w == 0.0) { continue; }
      let a = unpack2x16float(e.y); let b = unpack2x16float(e.z); let c = unpack2x16float(e.w);
      p += vec3f(a, b.x) * (0.001 * w); n += vec3f(b.y, c) * w;
    }
  }
  var turn = vec4f(0.0); var there = vec3f(0.0);
  if (counts.lives > 0u) {
    let e = links[counts.points + i / 2u]; let g = select(e.xy, e.zw, (i & 1u) == 1u);
    if ((g.x & 0xffffu) != 0xffffu) {
      let s = f32((g.y >> 16u) & 0xffu) / 255.0; let t = f32(g.y >> 24u) / 255.0;
      let on = vec3u(g.x & 0xffffu, g.x >> 16u, g.y & 0xffffu); let much = vec3f(s, t, 1.0 - s - t);
      let x = turned(on.x); let y = turned(on.y); let z = turned(on.z);
      turn = normalize(x * much.x + beside(y, x) * much.y + beside(z, x) * much.z);
      let a = told(on.x, 3u); let b = told(on.y, 3u); let c = told(on.z, 3u);
      // (Three points are flat, and flesh is round: it is as far over them as they have turned from one another. Between two points of a circle that is half of what each says.)
      let own = rotated(x, p - a) * much.x + rotated(y, p - b) * much.y + rotated(z, p - c) * much.z;
      there = told(on.x, 6u) * much.x + told(on.y, 6u) * much.y + told(on.z, 6u) * much.z
        + 0.5 * (own + rotated(turn, p - (a * much.x + b * much.y + c * much.z)));
      p += told(on.x, 0u) * much.x + told(on.y, 0u) * much.y + told(on.z, 0u) * much.z;
    }
  }
  let l = links[i];
  let bones = vec4u(l.x & 0xffffu, l.x >> 16u, l.y & 0xffffu, l.y >> 16u); let much = vec4f(unpack2x16unorm(l.z), unpack2x16unorm(l.w));
  var q = vec3f(0.0); var m = vec3f(0.0);
  for (var k = 0; k < 4; k++) {
    if (much[k] <= 0.0) { continue; }
    let o = bones[k] * 3u; let a = palette[o]; let b = palette[o + 1u]; let c = palette[o + 2u]; let v = vec4f(p, 1.0);
    q += vec3f(dot(a, v), dot(b, v), dot(c, v)) * much[k]; m += vec3f(dot(a.xyz, n), dot(b.xyz, n), dot(c.xyz, n)) * much[k];
  }
  // (What goes with the flesh turns as it does: between bones that have turned far apart, their mean says nothing. And a skin is where it has gone; a shirt too, where it lies on it.)
  if (dot(turn, turn) > 0.5) {
    m = rotated(turn, n);
    if (counts.lives > 1u) { q = there; } else { q = mix(q, there, bitcast<f32>(links[counts.points + (counts.points + 1u) / 2u + i / 4u][i & 3u])); }
  }
  m = normalize(m + vec3f(0.0, 1e-9, 0.0));
  let s = i * WIDE;
  made[s] = q.x; made[s + 1u] = q.y; made[s + 2u] = q.z; made[s + 3u] = m.x; made[s + 4u] = m.y; made[s + 5u] = m.z;
  for (var k = 6u; k < WIDE; k++) { made[s + k] = source[s + k]; }
}

// ——— Hairs ———
// A hair does not bend: it goes with its triangle, all of a piece. So nothing of its points is written: only how each hair has moved, three rows of four numbers (a turn, then a
// place), that a vertex stage applies to the points of the file. A million of them are ten megabytes an image less than the two hundred they were.

@group(0) @binding(4) var<storage, read> before: array<f32>;
@group(0) @binding(5) var<storage, read> after: array<f32>;

fn frame(a: vec3f, b: vec3f, c: vec3f) -> mat3x3f { let t = normalize(b - a); let n = normalize(cross(b - a, c - a)); return mat3x3f(t, n, cross(t, n)); }
fn was(i: u32) -> vec3f { let k = i * WIDE; return vec3f(before[k], before[k + 1u], before[k + 2u]); }
fn now(i: u32) -> vec3f { let k = i * WIDE; return vec3f(after[k], after[k + 1u], after[k + 2u]); }

// (`points`: how many hairs; `each`: the first number to write.)
@compute @workgroup_size(64) fn hairs(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= counts.points) { return; }
  let t = links[i];
  let a0 = was(t.x); let b0 = was(t.y); let c0 = was(t.z); let a1 = now(t.x); let b1 = now(t.y); let c1 = now(t.z);
  let turn = frame(a1, b1, c1) * transpose(frame(a0, b0, c0)); let to = (a1 + b1 + c1) / 3.0 - turn * ((a0 + b0 + c0) / 3.0);
  let s = counts.each + i * 12u;
  for (var k = 0u; k < 3u; k++) {
    made[s + 4u * k] = turn[0][k]; made[s + 4u * k + 1u] = turn[1][k]; made[s + 4u * k + 2u] = turn[2][k]; made[s + 4u * k + 3u] = to[k];
  }
}
