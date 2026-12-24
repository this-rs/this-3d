// What is beyond all surfaces, and between them and the eye: the skies and the fogs of a scene, by the laws of the tracer
// (`crates/optics/src/air.rs`) and of the page (`web/src/sky-shader.js`).

const NIGHT = vec3<f32>(0.0, 0.0003, 0.00075);
// How much of the sky the clouds cover, and how thick they are; the cosine of the edge of the disc of the sun, and the slope of that
// edge.
const COVER = 0.4;
const DEEP = 0.4;
const DISC_RIM = 0.9999566769464484;
const DISC_EDGE = 50000.0;

// The slope of the noise at a corner of its lattice, without a sine: every graphics processor has the same clouds.
fn cloud_corner(i: vec2<f32>) -> vec2<f32> {
  var p = fract(i.xyx * vec3<f32>(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yzx + 33.33);
  return fract((p.xx + p.yz) * p.zy) * 2.0 - 1.0;
}
fn cloud_noise(p: vec2<f32>) -> f32 {
  let i = floor(p);
  let f = p - i;
  let u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  let a = dot(cloud_corner(i), f);
  let b = dot(cloud_corner(i + vec2<f32>(1.0, 0.0)), f - vec2<f32>(1.0, 0.0));
  let c = dot(cloud_corner(i + vec2<f32>(0.0, 1.0)), f - vec2<f32>(0.0, 1.0));
  let e = dot(cloud_corner(i + 1.0), f - 1.0);
  return mix(mix(a, b, u.x), mix(c, e, u.x), u.y) * 1.6;
}
fn clouds(d: vec3<f32>, along: f32, kept: vec3<f32>, glow: vec3<f32>, light: vec3<f32>) -> vec3<f32> {
  // Where one looks at them, on a plane overhead.
  let at = d.xz / (d.y * 0.55) * 0.0002;
  var p = at * 1000.0;
  var noisy = 0.0;
  var loud = 1.0;
  for (var k = 0; k < 4; k++) {
    noisy += loud * cloud_noise(p);
    loud *= 0.5;
    p *= 2.0;
  }
  let thick = clamp(noisy * 0.7 + 0.5, 0.0, 1.0);
  let region = cloud_noise(at * 300.0) * 0.37 + 0.5;
  let least = 1.0 - clamp(COVER + (region - 0.5) * 0.6, 0.0, 1.0);
  let far = smoothstep(0.0, 0.06, d.y);
  let mask = smoothstep(least, least + 0.3, thick) * far;
  let day = smoothstep(-0.08, 0.3, view.zenith.y);
  let deep = max(0.0, thick - least);
  let beer = exp(deep * -4.0);
  let powder = 1.0 - beer * beer;
  let shade = mix(0.45, 1.0, clamp(beer * powder * 2.6, 0.0, 1.0));
  let silver = clamp(0.51 / pow(1.49 - along * 1.4, 1.5), 0.0, 3.0);
  let rim = mask * (1.0 - mask) * 4.0;
  let sunlit = view.zenith.w * kept * 0.22 * 0.04;
  let cloud = (glow * 0.04 + NIGHT + sunlit * shade + sunlit * silver * rim * 0.6) * max(day, 0.03);
  let share = (1.0 - exp(deep * DEEP * -12.0)) * far;
  let behind = light - 0.1 * kept * 0.04 * share;
  // Those that are far dissolve in the haze.
  return mix(behind, mix(behind, cloud, kept), share);
}
// The light that comes from a way, one long, with the disc of the sun or without.
fn sky_light(d: vec3<f32>, disc: f32) -> vec3<f32> {
  if (view.sky == 0u) {
    return view.behind.rgb;
  }
  if (view.sky == 1u) {
    let height = asin(clamp(d.y, -1.0, 1.0)) * 0.6366197723675814;
    return select(mix(view.horizon.rgb, view.ground.rgb, pow(max(-height, 0.0), 0.4)), mix(view.horizon.rgb, view.zenith.rgb, pow(max(height, 0.0), 0.6)), height >= 0.0);
  }
  let sun = view.zenith.xyz;
  let bright = view.zenith.w;
  let molecules = view.horizon.rgb;
  let haze = view.ground.rgb;
  // The way through the air: longer towards the horizon.
  let zenith = acos(clamp(d.y, 0.0, 1.0));
  let through = 1.0 / (cos(zenith) + 0.15 * pow(93.885 - degrees(zenith), -1.253));
  let along = dot(d, sun);
  let kept = exp(-(molecules * 8400.0 * through + haze * 1250.0 * through));
  let turn = along * 0.5 + 0.5;
  let by_molecules = 0.05968310365946075 * (1.0 + turn * turn);
  let by_haze = 0.07957747154594767 * 0.36 * pow(1.64 - 1.6 * along, -1.5);
  let scattered = bright * (molecules * by_molecules + haze * by_haze) / (molecules + haze);
  let glow = pow(scattered * (1.0 - kept), vec3<f32>(1.5)) * mix(vec3<f32>(1.0), sqrt(scattered * kept), clamp(pow(1.0 - sun.y, 5.0), 0.0, 1.0));
  let light = (glow + 0.1 * kept) * 0.04 + NIGHT + min(bright * kept, vec3<f32>(80.0)) * (760.0 * disc * clamp((along - DISC_RIM) * DISC_EDGE, 0.0, 1.0));
  if (d.y > 0.0) {
    return clouds(d, along, kept, glow, light);
  }
  return light;
}

// What of a light is left past the fog, `far` being how far along the axis of the view.
fn past_fog(light: vec3<f32>, far: f32) -> vec3<f32> {
  if (view.fog == 0u) {
    return light;
  }
  let thick = view.mist.w * far;
  return mix(light, view.mist.rgb, select(1.0 - exp(-thick * thick), smoothstep(view.mist.w, view.limits.x, far), view.fog == 1u));
}
