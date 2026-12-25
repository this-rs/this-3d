// Where light that goes on is looked for in this frame: at one pixel of each tile, another one each time.

@group(1) @binding(0) var<storage, read> drawn: array<Drawn>;
@group(1) @binding(1) var seen: texture_2d<u32>;
@group(1) @binding(2) var depth: texture_depth_2d;
@group(1) @binding(3) var<storage, read_write> glow: array<u32>;
fn glow_word(at: u32) -> u32 {
  return glow[at];
}

fn told_normal(it: Drawn, across: mat3x3<f32>, first: u32, looks: u32, v: u32) -> vec4<f32> {
  let look = first + v * looks;
  let agree = select(words[look] >> 22u, words[look + 1u] >> 24u, looks == 2u) & 255u;
  return vec4<f32>(normalize(across * unfolded(words[look])), f32(agree) / 255.0);
}

@compute @workgroup_size(8, 8)
fn leave(@builtin(global_invocation_id) id: vec3<u32>) {
  if (any(id.xy >= view.tiles)) {
    return;
  }
  let tile = tile_at(vec2<i32>(id.xy));
  let to = spot_of(tile);
  // Nothing came yet.
  glow[soft_of(tile, 0u) + 7u] = 0u;
  // By a step that is no part of any small number, so that they all have their turn.
  let turn = (view.count * 7u + id.x * 5u + id.y * 11u) % (view.tile * view.tile);
  let pixel = min(id.xy * view.tile + vec2<u32>(turn % view.tile, turn / view.tile), view.size - 1u);
  let who = textureLoad(seen, pixel, 0).x;
  if (who == 0xffffffffu) {
    glow[to + 3u] = 0u;
    glow[to + 11u] = 0u;
    return;
  }
  let it = drawn[who >> 7u];
  let mesh = mesh_of(things[it.thing].mesh);
  let rows = things[it.thing].now;
  let p = vec2<f32>(pixel) + 0.5;
  let way = way_of(p);
  // The place itself, on the triangle that is seen: from how deep it is, it would be off by as much as a pixel is wide.
  let a = place_of(it, corner_of(it, who & 127u, 0u)) * mesh.step;
  let b = place_of(it, corner_of(it, who & 127u, 1u)) * mesh.step;
  let c = place_of(it, corner_of(it, who & 127u, 2u)) * mesh.step;
  let wa = put(rows, a);
  let wb = put(rows, b);
  let wc = put(rows, c);
  let n = cross(wb - wa, wc - wa);
  let face = normalize(n);
  let far = clamp(dot(wa - view.eye, n) / dot(way, n), 0.0, 1e6);
  let place = view.eye + way * far;
  // The share that each corner has in it.
  let whole = dot(n, n);
  let part = vec3<f32>(dot(cross(wb - place, wc - place), n), dot(cross(wc - place, wa - place), n), dot(cross(wa - place, wb - place), n)) / whole;
  let x = vec3<f32>(rows[0].x, rows[1].x, rows[2].x);
  let y = vec3<f32>(rows[0].y, rows[1].y, rows[2].y);
  let z = vec3<f32>(rows[0].z, rows[1].z, rows[2].z);
  let across = mat3x3<f32>(cross(y, z), cross(z, x), cross(x, y));
  let looks = select(1u, 2u, mesh.uv_step > 0.0);
  let first = looks_of(it);
  let na = told_normal(it, across, first, looks, corner_of(it, who & 127u, 0u));
  let nb = told_normal(it, across, first, looks, corner_of(it, who & 127u, 1u));
  let nc = told_normal(it, across, first, looks, corner_of(it, who & 127u, 2u));
  let normal = normalize(na.xyz * na.w * part.x + nb.xyz * nb.w * part.y + nc.xyz * nc.w * part.z + 1e-6 * face);
  let before = put(things[it.thing].before, a * part.x + b * part.y + c * part.z);
  let then_ = view.before * vec4<f32>(before, 1.0);
  let uv = then_.xy / max(then_.w, 1e-6) * vec2<f32>(0.5, -0.5) + 0.5;
  glow[to] = bitcast<u32>(place.x);
  glow[to + 1u] = bitcast<u32>(place.y);
  glow[to + 2u] = bitcast<u32>(place.z);
  glow[to + 3u] = folded(normal);
  glow[to + 4u] = bitcast<u32>(before.x);
  glow[to + 5u] = bitcast<u32>(before.y);
  glow[to + 6u] = bitcast<u32>(before.z);
  glow[to + 7u] = folded(face);
  glow[to + 8u] = pack2x16float(select(vec2<f32>(-1.0), uv, then_.w > 0.0));
  // How far away, or nothing where nobody is seen.
  glow[to + 11u] = bitcast<u32>(max(far * length(way), 1e-3));
}
