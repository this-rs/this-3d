// Where a surface that is smooth enough sends the eye: one way for each two by two pixels, to what it meets first, in sight or not. In a
// picture that is told from frame to frame, every other block follows its way in a frame, and the others take what came back the frame
// before, from where their place was then.
//
// Who goes side by side wait for one another, until the longest way among them is at its end: ways left out here and there would save
// nothing. So each of those that go here has two blocks, and all of them begin with the one whose turn it is to follow its way.

@group(1) @binding(0) var<storage, read> drawn: array<Drawn>;
@group(1) @binding(1) var seen: texture_2d<u32>;
@group(1) @binding(3) var<storage, read> matters: array<Matter>;
@group(1) @binding(4) var<storage, read> fronts: array<vec4<u32>>;
@group(1) @binding(5) var<storage, read> near: array<vec4<u32>>;
@group(1) @binding(8) var glint: texture_storage_2d<rgba32uint, write>;
@group(1) @binding(9) var glint_way: texture_storage_2d<rg32uint, write>;
@group(1) @binding(10) var glossy: texture_storage_2d<rgba16float, write>;
@group(1) @binding(11) var past: texture_2d<f32>;
// Along which way each of those came back.
@group(1) @binding(12) var past_way: texture_2d<u32>;
fn front_four(at: u32) -> vec4<u32> {
  return fronts[at];
}
fn near_four(at: u32) -> vec4<u32> {
  return near[at >> 2u];
}
fn near_word(at: u32) -> u32 {
  return near[at >> 2u][at & 3u];
}

// Of one block. `waits`: it is not its turn, and in a picture that is told from frame to frame it follows no way.
fn block_of(block: vec2<u32>, waits: bool) {
  // Where the way ends and what is there; which way it goes, and how far from the eye it began: -1 where there is none, -2 where what came
  // back before is kept, and then the way is the one that it came back along.
  var met = vec4<u32>(0u, 0u, 0u, NOBODY);
  var went = vec2<u32>(0u, bitcast<u32>(-1.0));
  let pixel = min(2u * block + turn_in_block(), view.size - 1u);
  let who = textureLoad(seen, pixel, 0).x;
  if (who != 0xffffffffu) {
    let it = drawn[who >> 7u];
    let matter = matters[it.matter];
    // What a picture tells of how smooth a place is, is not looked at yet; what water leaves of it is, by the wettest place of its cluster.
    if (matter.roughness * least_rough(it) < GLOSSY && (it.tinted != 0u || !(wears(matter.sides) && it.uv_step > 0.0))) {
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
      // What came back to a block that followed its way in the frame before, from a place as far ahead of the eye as this one was then,
      // is kept for this one, with the way that it came back along: across the line where two faces meet, a block is as far ahead and
      // sees something else, and it is by that way that a pixel knows what is its own (`stands_for`). What moves or bends was elsewhere,
      // and follows its way anew.
      var kept = false;
      var came = 0u;
      let own = things[it.thing];
      let stands = own.bones == 0u && all(own.now[0] == own.before[0]) && all(own.now[1] == own.before[1]) && all(own.now[2] == own.before[2]);
      let leaves = waits && (view.flags & (STEADY | KNOWN)) == (STEADY | KNOWN);
      if (leaves && stands) {
        let then_ = view.before * vec4<f32>(place, 1.0);
        if (then_.w > 0.0) {
          let spot = vec2<i32>(floor((then_.xy / then_.w * vec2<f32>(0.5, -0.5) + 0.5) * vec2<f32>(view.size) * 0.5));
          let many = vec2<i32>((view.size + 1u) / 2u);
          var beside = array<vec2<i32>, 5>(vec2<i32>(0, 0), vec2<i32>(1, 0), vec2<i32>(-1, 0), vec2<i32>(0, 1), vec2<i32>(0, -1));
          for (var k = 0; k < 5 && !kept; k++) {
            let c = spot + beside[k];
            if (all(c >= vec2<i32>(0)) && all(c < many)) {
              let old = textureLoad(past, c, 0);
              // Less than nothing: taken over itself, and not to be taken over again.
              if (old.a > 0.0 && abs(old.a - then_.w) < 0.05 * then_.w) {
                textureStore(glossy, block, vec4<f32>(old.rgb, -(view.clip * vec4<f32>(place, 1.0)).w));
                kept = true;
                came = textureLoad(past_way, c, 0).x;
              }
            }
          }
        }
      }
      // Where nothing is kept, those beside it that followed their ways in this frame stand for it.
      if (kept) {
        went = vec2<u32>(came, bitcast<u32>(-2.0));
      } else if (!leaves) {
        find_world();
        // As the clusters that it meets are told more coarsely, it begins as far over the surface as they may be off.
        let foot = foot_at(place);
        let start = place + face * foot;
        let found = meets(start, goes, 0.25 * foot, 1e9);
        if (found.lump != NOBODY) {
          met = vec4<u32>(bitcast<vec3<u32>>(start + goes * found.far), (found.lump << 8u) | found.triangle);
        }
        went = vec2<u32>(folded(goes), bitcast<u32>(far * length(way)));
      }
    }
  }
  textureStore(glint, block, met);
  textureStore(glint_way, block, vec4<u32>(went, 0u, 0u));
}

@compute @workgroup_size(8, 8)
fn glance(@builtin(global_invocation_id) id: vec3<u32>) {
  let many = (view.size + 1u) / 2u;
  for (var k = 0u; k < 2u; k++) {
    let block = vec2<u32>(2u * id.x + ((id.y + view.count + k) & 1u), id.y);
    if (all(block < many)) {
      block_of(block, k == 1u);
    }
  }
}
