// Which pages of the pictures that lie on surfaces are looked at: a bit for each. Of every sixteen pixels one is asked in a frame, another
// one each time; or all of them, for whoever waits until all is there.

@group(1) @binding(0) var<storage, read> drawn: array<Drawn>;
@group(1) @binding(1) var seen: texture_2d<u32>;
@group(1) @binding(2) var<storage, read> matters: array<Matter>;
@group(1) @binding(3) var<storage, read_write> asked: array<atomic<u32>>;
@group(1) @binding(4) var<storage, read> fronts: array<vec4<u32>>;
fn front_four(at: u32) -> vec4<u32> {
  return fronts[at];
}
fn spot_told(it: Drawn, who: u32, v: u32) -> vec3<f32> {
  if (hangs(it)) {
    return bitcast<vec3<f32>>(front_four(borne_of(who) + 2u * v).xyz);
  }
  return place_of(it, v);
}

fn shares_of(a: vec3<f32>, b: vec3<f32>, c: vec3<f32>, at: vec2<f32>) -> vec3<f32> {
  let p = a.xy - at * a.z;
  let q = b.xy - at * b.z;
  let r = c.xy - at * c.z;
  let part = vec3<f32>(q.x * r.y - q.y * r.x, r.x * p.y - r.y * p.x, p.x * q.y - p.y * q.x);
  return part / (part.x + part.y + part.z);
}

@compute @workgroup_size(8, 8)
fn ask(@builtin(global_invocation_id) id: vec3<u32>) {
  let first = view.count * 7u + id.x * 5u + id.y * 11u;
  let many = select(1u, 16u, (view.flags & WHOLE) != 0u);
  for (var k = 0u; k < many; k++) {
    let turn = (first + k) % 16u;
    asked_by(4u * id.xy + vec2<u32>(turn & 3u, turn >> 2u));
  }
}
fn asked_by(pixel: vec2<u32>) {
  if (any(pixel >= view.size)) {
    return;
  }
  let who = textureLoad(seen, pixel, 0).x;
  if (who == 0xffffffffu) {
    return;
  }
  let it = drawn[who >> 7u];
  let mesh = mesh_of(things[it.thing].mesh);
  let matter = matters[things[it.thing].matter + (words[mesh.clusters + 16u * it.cluster + 14u] & 0xffffu)];
  if (!is_dressed(matter.sides) || !(mesh.uv_step > 0.0)) {
    return;
  }
  let v = vec3<u32>(corner_of(it, who & 127u, 0u), corner_of(it, who & 127u, 1u), corner_of(it, who & 127u, 2u));
  let rows = things[it.thing].now;
  let a = on_screen(put(rows, spot_told(it, who >> 7u, v.x) * mesh.step));
  let b = on_screen(put(rows, spot_told(it, who >> 7u, v.y) * mesh.step));
  let c = on_screen(put(rows, spot_told(it, who >> 7u, v.z) * mesh.step));
  let step = 2.0 / vec2<f32>(view.size);
  let at = (vec2<f32>(pixel) + 0.5) * vec2<f32>(step.x, -step.y) + vec2<f32>(-1.0, 1.0);
  let beside = beside_pixel(pixel);
  let laid = laid_at(mat3x2<f32>(corner_laid(it, mesh, v.x), corner_laid(it, mesh, v.y), corner_laid(it, mesh, v.z)),
    shares_of(a, b, c, at), shares_of(a, b, c, at + vec2<f32>(beside.x, 0.0)), shares_of(a, b, c, at + vec2<f32>(0.0, beside.y)));
  let sides = sides_of(matter.sides);
  let level = level_wanted(sides, laid.right, laid.down);
  // The last page of each is always there.
  if (level >= large_levels(sides)) {
    return;
  }
  let leaf = matter.leaf + spot_on(sides, level, inside(laid.at, sides.beyond).at).leaf;
  let bit = 1u << (leaf & 31u);
  if ((atomicLoad(&asked[leaf >> 5u]) & bit) == 0u) {
    atomicOr(&asked[leaf >> 5u], bit);
  }
}
fn on_screen(p: vec3<f32>) -> vec3<f32> {
  let c = view.clip * vec4<f32>(p, 1.0);
  return c.xyw;
}
