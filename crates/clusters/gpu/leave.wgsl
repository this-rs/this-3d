// Where light that goes on is looked for in this frame: at one pixel of each tile, another one each time.

@group(1) @binding(0) var<storage, read> drawn: array<Drawn>;
@group(1) @binding(1) var seen: texture_2d<u32>;
@group(1) @binding(2) var depth: texture_depth_2d;
@group(1) @binding(3) var<storage, read_write> glow: array<vec4<u32>>;
@group(1) @binding(4) var<storage, read_write> cells: array<atomic<u32>>;
@group(1) @binding(5) var<storage, read> fronts: array<vec4<u32>>;
fn front_four(at: u32) -> vec4<u32> {
  return fronts[at];
}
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

// Numbers that lie as far as can be from those of the tiles beside it (Jimenez 2014).
fn scattered(p: vec2<f32>) -> f32 {
  return fract(52.9829189 * fract(dot(p, vec2<f32>(0.06711056, 0.00583715))));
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
  let rows = things[it.thing].now;
  let p = vec2<f32>(pixel) + 0.5;
  let way = way_of(p);
  // The place itself, on the triangle that is seen: from how deep it is, it would be off by as much as a pixel is wide.
  let v = corners_of(it, who & 127u);
  let a = corner_told(it, who >> 7u, v.x);
  let b = corner_told(it, who >> 7u, v.y);
  let c = corner_told(it, who >> 7u, v.z);
  let wa = put(rows, a.at.spot * it.step);
  let wb = put(rows, b.at.spot * it.step);
  let wc = put(rows, c.at.spot * it.step);
  let n = cross(wb - wa, wc - wa);
  let face = normalize(n);
  let far = clamp(dot(wa - view.eye, n) / dot(way, n), 0.0, 1e6);
  let place = view.eye + way * far;
  // The share that each corner has in it.
  let whole = dot(n, n);
  let part = vec3<f32>(dot(cross(wb - place, wc - place), n), dot(cross(wc - place, wa - place), n), dot(cross(wa - place, wb - place), n)) / whole;
  let across = across_of(rows);
  let normal = normalize(normalize(across * a.at.out) * a.agree * part.x + normalize(across * b.at.out) * b.agree * part.y
    + normalize(across * c.at.out) * c.agree * part.z + 1e-6 * face);
  let before = put(things[it.thing].before, (a.at.was * part.x + b.at.was * part.y + c.at.was * part.z) * it.step);
  let then_ = view.before * vec4<f32>(before, 1.0);
  // How many pixels it has gone since. That a frame was put aside is no way that anything went: at rest it is nothing, to the last bit but
  // a few, and a tile goes on from itself alone.
  let was = (then_.xy / max(then_.w, 1e-6) * vec2<f32>(0.5, -0.5) + 0.5) * vec2<f32>(view.size) - view.aside.zw;
  let moved = clamp(p - view.aside.xy - was, vec2<f32>(-6e4), vec2<f32>(6e4));
  let v2 = (view.flags & GI_V2_STATIC) != 0u;
  put_four(to, vec4<u32>(bitcast<vec3<u32>>(place), folded(select(normal,face,v2))));
  if(v2){
    // Static reference does not reproject; preserve canonical surface identity
    // in the three words formerly used by the previous world position.
    put_four(to+4u,vec4<u32>(it.thing,it.cluster,who&127u,folded(face)));
  }else{
    put_four(to + 4u, vec4<u32>(bitcast<vec3<u32>>(before), folded(face)));
  }
  var goes = vec4<f32>(0.0);
  if (((id.x ^ (id.y + view.count)) & 1u) == 0u) {
    let at = vec2<f32>(id.xy);
    seed = mixed(tile + mixed(view.count));
    let u=fract(vec2<f32>(scattered(at), scattered(at.yx + 47.0)) + f32((view.count >> 1u) % 4096u) * vec2<f32>(0.7548776662, 0.5698402910));
    if(v2){
      if(v2_valid()){
        // Draw by admitted sample ordinal, not elapsed frames. A slow pending
        // path may skip many turns but cannot select a different next sample.
        let h=v2_header();
        let ordinal=v2_ledger(tile).d_light_n.w;
        seed=mixed(tile+mixed(h.epoch.x)+mixed(ordinal));
        let sample=vec2<f32>(chance(),chance());
        goes=vec4<f32>(way_out(face,sample),1.0);
        v2_admit(tile,vec4<u32>(it.thing,it.cluster,who&127u,pixel.y*view.size.x+pixel.x),place,folded(goes.xyz),folded(face),seed);
      }
    }else{
      goes = way_from(place, normal, u);
      let below = dot(goes.xyz, face);
      if (below < 0.0) {
        goes = vec4<f32>(goes.xyz - 2.0 * below * face, goes.w);
      }
    }
  }
  // How far it has gone on the screen; which way light is looked for from there, if the tile has its turn, and by how much that counts; and how
  // far away it is, or nothing where nobody is seen.
  put_four(to + 8u, vec4<u32>(pack2x16float(select(vec2<f32>(6e4), moved, then_.w > 0.0)), folded(goes.xyz), bitcast<u32>(goes.w), bitcast<u32>(max(far * length(way), 1e-3))));
}
