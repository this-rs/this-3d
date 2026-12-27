// What comes back along the way that a smooth surface sends the eye: from what it met, what falls there from the sun, from the lamps
// and from all around, as far as that is known; or what is beyond all things.

@group(1) @binding(8) var glint: texture_2d<u32>;
@group(1) @binding(9) var glint_way: texture_2d<u32>;
@group(1) @binding(10) var glossy: texture_storage_2d<rgba16float, write>;

@compute @workgroup_size(8, 8)
fn shine(@builtin(global_invocation_id) id: vec3<u32>) {
  if (any(id.xy >= (view.size + 1u) / 2u)) {
    return;
  }
  let went = textureLoad(glint_way, id.xy, 0).xy;
  let from_eye = bitcast<f32>(went.y);
  if (from_eye < 0.0) {
    // `glance.wgsl` has kept what came back before, or there is nothing to keep.
    if (from_eye > -1.5) {
      textureStore(glossy, id.xy, vec4<f32>(0.0));
    }
    return;
  }
  let met = textureLoad(glint, id.xy, 0);
  let way = opened_out(went.x);
  var light = vec3<f32>(0.0);
  if (met.w == NOBODY) {
    if (view.sky == 0u) {
      light = beyond(way);
    } else {
      light = sky_light(way, 0.0);
    }
  } else {
    let lump = met.w >> 8u;
    let place = bitcast<vec3<f32>>(met.xyz);
    let face = across_at(Meeting(0.0, lump, met.w & 127u, true, 0u), way);
    seed = mixed(id.x + mixed(id.y + mixed(view.count + 5u)));
    let foot = foot_at(place);
    let rough = near_number(lump_at(lump) + LUMP_OFF);
    let color = color_there(lump, met.w & 127u, place, max(foot, 2.0 * pixel_wide() * (from_eye + distance(place, view.eye))));
    var falls = view.sunlight.rgb * sun_on(place, face, foot, rough) + lamps_on(place, face, foot, rough);
    let around = known_at(place, face);
    falls += select(mix(view.below.rgb, view.above.rgb, 0.5 * face.y + 0.5), around.rgb, around.a > 0.0);
    light = color * falls / (0.5 * TURN) + near_triple(lump_at(lump) + 12u);
  }
  // With how far ahead of the eye the surface is, for whom this is of use.
  let pixel = min(2u * id.xy + turn_in_block(), view.size - 1u);
  textureStore(glossy, id.xy, vec4<f32>(min(light, vec3<f32>(64000.0)), from_eye / length(way_of(vec2<f32>(pixel) + 0.5))));
}
