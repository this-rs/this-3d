// Where light that goes on is looked for in this frame: at one pixel of each tile, another one each time.

@group(1) @binding(0) var<storage, read> drawn: array<Drawn>;
@group(1) @binding(1) var seen: texture_2d<u32>;
@group(1) @binding(2) var depth: texture_depth_2d;
@group(1) @binding(3) var<storage, read_write> glow: array<vec4<u32>>;
fn glow_four(at: u32) -> vec4<u32> {
  return glow[at >> 2u];
}
fn glow_word(at: u32) -> u32 {
  return glow[at >> 2u][at & 3u];
}
fn put_four(at: u32, v: vec4<u32>) {
  glow[at >> 2u] = v;
}
fn put_word(at: u32, x: u32) {
  glow[at >> 2u][at & 3u] = x;
}

fn told_normal(it: Drawn, across: mat3x3<f32>, first: u32, looks: u32, v: u32) -> vec4<f32> {
  let look = first + v * looks;
  let agree = select(words[look] >> 22u, words[look + 1u] >> 24u, looks == 2u) & 255u;
  return vec4<f32>(normalize(across * unfolded(words[look])), f32(agree) / 255.0);
}

// Numbers that lie as far as can be from those of the tiles beside it (Jimenez 2014).
fn scattered(p: vec2<f32>) -> f32 {
  return fract(52.9829189 * fract(dot(p, vec2<f32>(0.06711056, 0.00583715))));
}
// A way out of a surface, the more of them the more it is straight out: what comes along each counts the same.
fn out_of(n: vec3<f32>, u: vec2<f32>) -> vec3<f32> {
  let side = normalize(select(vec3<f32>(-n.y, n.x, 0.0), vec3<f32>(0.0, -n.z, n.y), abs(n.x) < 0.5));
  let r = sqrt(u.x);
  return normalize(side * (r * cos(6.283185307179586 * u.y)) + cross(n, side) * (r * sin(6.283185307179586 * u.y)) + n * sqrt(max(1.0 - u.x, 0.0)));
}
// Of the ways from a tile, so many go wherever light may come from, each as often as it counts; the others where it came from of late.
const ANYWHERE = 0.5;
// Which way to go from there, and by how much what comes along it counts, to make up for that it was likelier or less so than it counts.
fn way_from(t: vec2<u32>, normal: vec3<f32>, u: vec2<f32>) -> vec4<f32> {
  let at = guide_of(t) + WORTH;
  var worth: array<f32, 64>;
  var all_ = 0.0;
  for (var k = 0u; k < 8u; k++) {
    let four = glow_four(at + 4u * k);
    for (var i = 0u; i < 4u; i++) {
      let two = unpack2x16float(four[i]);
      for (var j = 0u; j < 2u; j++) {
        let field = 8u * k + 2u * i + j;
        // A field that is cut by the plane of the surface is in part over it.
        let own = two[j] * (max(dot(way_in(field, vec2<f32>(0.5)), normal), 0.0) + 0.08);
        worth[field] = own;
        all_ += own;
      }
    }
  }
  let known = all_ > 0.0 && (view.flags & KNOWN) != 0u;
  let anywhere = select(1.0, ANYWHERE, known);
  var way: vec3<f32>;
  if (u.x < anywhere) {
    way = out_of(normal, vec2<f32>(u.x / anywhere, u.y));
  } else {
    var left = (u.x - anywhere) / (1.0 - anywhere) * all_;
    var field = 0u;
    for (; field < 63u && left >= worth[field]; field++) {
      left -= worth[field];
    }
    way = way_in(field, vec2<f32>(clamp(left / max(worth[field], 1e-20), 0.0, 0.999), u.y));
    // One that goes under the surface goes over it instead.
    way = way - 2.0 * min(dot(way, normal), 0.0) * normal;
  }
  if (!known) {
    return vec4<f32>(way, 1.0);
  }
  let slant = max(dot(way, normal), 1e-4);
  let even = slant * 0.3183098861837907;
  let under = way - 2.0 * slant * normal;
  let told = (worth[field_of(way)] + worth[field_of(under)]) / all_ * (64.0 / 12.566370614359172);
  return vec4<f32>(way, even / (anywhere * even + (1.0 - anywhere) * told));
}

@compute @workgroup_size(8, 8)
fn leave(@builtin(global_invocation_id) id: vec3<u32>) {
  if (any(id.xy >= view.tiles)) {
    return;
  }
  let tile = tile_at(vec2<i32>(id.xy));
  let to = spot_of(tile);
  // Nothing came yet.
  put_word(soft_of(tile, 0u) + 7u, 0u);
  let pixel = pixel_of(id.xy);
  let who = textureLoad(seen, pixel, 0).x;
  if (who == 0xffffffffu) {
    put_word(to + 3u, 0u);
    put_word(to + 11u, 0u);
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
  put_four(to, vec4<u32>(bitcast<vec3<u32>>(place), folded(normal)));
  put_four(to + 4u, vec4<u32>(bitcast<vec3<u32>>(before), folded(face)));
  var goes = vec4<f32>(0.0);
  if (((id.x ^ (id.y + view.count)) & 1u) == 0u) {
    let at = vec2<f32>(id.xy);
    goes = way_from(id.xy, normal, fract(vec2<f32>(scattered(at), scattered(at.yx + 47.0)) + f32(view.count % 4096u) * vec2<f32>(0.7548776662, 0.5698402910)));
    let below = dot(goes.xyz, face);
    if (below < 0.0) {
      goes = vec4<f32>(goes.xyz - 2.0 * below * face, goes.w);
    }
  }
  // Where it was on the screen; which way light is looked for from there, if the tile has its turn, and by how much that counts; and how
  // far away it is, or nothing where nobody is seen.
  put_four(to + 8u, vec4<u32>(pack2x16float(select(vec2<f32>(-1.0), uv, then_.w > 0.0)), folded(goes.xyz), bitcast<u32>(goes.w), bitcast<u32>(max(far * length(way), 1e-3))));
}
