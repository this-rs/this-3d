// Where a surface that is smooth enough sends the eye: one way for each two by two pixels, to what it meets first, in sight or not.

@group(1) @binding(0) var<storage, read> drawn: array<Drawn>;
@group(1) @binding(1) var seen: texture_2d<u32>;
@group(1) @binding(3) var<storage, read> matters: array<Matter>;
@group(1) @binding(4) var<storage, read> fronts: array<vec4<u32>>;
@group(1) @binding(5) var<storage, read> near: array<vec4<u32>>;
@group(1) @binding(8) var glint: texture_storage_2d<rgba32uint, write>;
@group(1) @binding(9) var glint_way: texture_storage_2d<rg32uint, write>;
fn front_four(at: u32) -> vec4<u32> {
  return fronts[at];
}
fn near_four(at: u32) -> vec4<u32> {
  return near[at >> 2u];
}
fn near_word(at: u32) -> u32 {
  return near[at >> 2u][at & 3u];
}

@compute @workgroup_size(8, 8)
fn glance(@builtin(global_invocation_id) id: vec3<u32>) {
  if (any(id.xy >= (view.size + 1u) / 2u)) {
    return;
  }
  // Where the way ends and what is there; which way it goes, and how far from the eye it began, or less than nothing where none did.
  var met = vec4<u32>(0u, 0u, 0u, NOBODY);
  var went = vec2<u32>(0u, bitcast<u32>(-1.0));
  let pixel = min(2u * id.xy + turn_in_block(), view.size - 1u);
  let who = textureLoad(seen, pixel, 0).x;
  if (who != 0xffffffffu && ((view.flags & 65536u) == 0u || ((id.x + id.y + view.count) & 1u) == 0u)) {
    let it = drawn[who >> 7u];
    let matter = matters[it.matter];
    // What a picture tells of how smooth a place is, is not looked at yet.
    if (matter.roughness < GLOSSY && !(wears(matter.sides) && it.uv_step > 0.0)) {
      let rows = things[it.thing].now;
      let way = way_of(vec2<f32>(pixel) + 0.5);
      let v = corners_of(it, who & 127u);
      let a = corner_told(it, who >> 7u, v.x);
      let b = corner_told(it, who >> 7u, v.y);
      let c = corner_told(it, who >> 7u, v.z);
      let wa = put(rows, a.at.spot * it.step);
      let wb = put(rows, b.at.spot * it.step);
      let wc = put(rows, c.at.spot * it.step);
      let n = cross(wb - wa, wc - wa);
      let far = clamp(dot(wa - view.eye, n) / dot(way, n), 0.0, 1e6);
      let place = view.eye + way * far;
      let part = vec3<f32>(dot(cross(wb - place, wc - place), n), dot(cross(wc - place, wa - place), n), dot(cross(wa - place, wb - place), n)) / dot(n, n);
      let across = across_of(rows);
      var normal = normalize(normalize(across * a.at.out) * part.x + normalize(across * b.at.out) * part.y + normalize(across * c.at.out) * part.z + 1e-6 * normalize(n));
      var face = normalize(n);
      // A surface that is seen from behind sends the eye back to the side that it is seen from.
      let toward = normalize(way);
      if (dot(face, toward) > 0.0) {
        face = -face;
        normal = -normal;
      }
      var goes = reflect(toward, normal);
      let below = dot(goes, face);
      if (below < 0.0) {
        goes -= 2.0 * below * face;
      }
      find_world();
      // As the clusters that it meets are told more coarsely, it begins as far over the surface as they may be off.
      let foot = foot_at(place);
      let start = place + face * foot;
      let found = meets(start, goes, 0.25 * foot, select(1e9, 0.0, (view.flags & 262144u) != 0u));
      if (found.lump != NOBODY) {
        met = vec4<u32>(bitcast<vec3<u32>>(start + goes * found.far), (found.lump << 8u) | found.triangle);
      }
      went = vec2<u32>(folded(goes), bitcast<u32>(far * length(way)));
    }
  }
  textureStore(glint, id.xy, met);
  textureStore(glint_way, id.xy, vec4<u32>(went, 0u, 0u));
}
