// What a surface sends to the eye of the light that falls on it: the laws of the tracer (`crates/optics/src/interface.rs`), which
// are those of Three. Rough facets over a body that scatters, and the light that goes from one facet to another comes out too.

struct Matter {
  color: vec3<f32>,
  roughness: f32,
  emission: vec3<f32>,
  metal: f32,
  ior: f32,
  spare0: f32,
  spare1: f32,
  spare2: f32,
}

const PI = 3.141592653589793;
// Smoother than this, a face would show no lamp.
const SMOOTHEST = 0.045;
const STEPS = 16.0;

// Of light on facets that reflect it all, by their roughness and the slant of the view: the part that one bounce does not send
// back out, and that which the grazing term weighs.
fn bounced(roughness: f32, slant: f32) -> vec2<f32> {
  let at = clamp(vec2<f32>(roughness, slant) * STEPS - 0.5, vec2<f32>(0.0), vec2<f32>(STEPS - 1.0));
  let k = min(vec2<u32>(at), vec2<u32>(14u));
  let t = at - vec2<f32>(k);
  let i = k.x * 16u + k.y;
  return mix(mix(lost(i), lost(i + 1u), t.y), mix(lost(i + 16u), lost(i + 17u), t.y), t.x);
}
fn lost(i: u32) -> vec2<f32> {
  let two = table[i / 2u];
  return select(two.xy, two.zw, i % 2u == 1u);
}
fn schlick(head_on: vec3<f32>, slant: f32) -> vec3<f32> {
  let k = 1.0 - clamp(slant, 0.0, 1.0);
  let k2 = k * k;
  return head_on + (1.0 - head_on) * (k2 * k2 * k);
}

// The mean of the slants, those under nothing left out, that bumps too small to be drawn have to a lamp or to an eye: they lean by
// as much as their mean is short of one, some of them towards it and some away. Where they all agree that is the slant.
fn facing(slant: f32, agree: f32) -> f32 {
  let mean = agree * slant;
  let spread = sqrt(max((1.0 - agree) * (1.0 - slant * slant), 0.0));
  if (spread < 1e-3) {
    return max(mean, 0.0);
  }
  let z = clamp(mean / spread, -6.0, 6.0);
  let under = 1.0 / (1.0 + exp(-1.5976 * z - 0.07056 * z * z * z));
  return max(mean * under + spread * 0.39894228 * exp(-0.5 * z * z), 0.0);
}

// How a lamp lights the bumps that an eye sees of such a place. It sees more of those that lean towards it: more light comes from
// them if the lamp is on its side, and less if it is on the other (Oren and Nayar 1994).
fn lit_by(normal: vec3<f32>, eye: vec3<f32>, lamp: vec3<f32>, agree: f32) -> f32 {
  let slant = dot(normal, lamp);
  let seen = dot(normal, eye);
  let lean = (1.0 - agree) * (dot(eye, lamp) - slant * seen) / max(facing(seen, agree) * agree, 1e-3);
  return min(facing(slant + lean, agree), 1.0);
}

struct Surface {
  normal: vec3<f32>,
  view: vec3<f32>,
  seen: f32,
  body: vec3<f32>,
  clear: vec3<f32>,
  tinted: vec3<f32>,
  again: vec3<f32>,
  // Of light from all around: what the body scatters of it, and what the facets send back.
  ambient: vec3<f32>,
  shine: vec3<f32>,
  a2: f32,
}

// `bend` is what the surface turns by within a pixel: its highlights are as wide as that at least. `agree` is how far the bumps
// agree that are too small to be drawn, which are rough too.
fn surface_of(matter: Matter, normal: vec3<f32>, eye: vec3<f32>, bend: f32, agree: f32) -> Surface {
  let smooth_ = min(max(matter.roughness, SMOOTHEST) + bend, 1.0);
  let slopes = smooth_ * smooth_ * smooth_ * smooth_ + 2.0 * (1.0 - agree);
  let roughness = min(sqrt(sqrt(slopes)), 1.0);
  let seen = min(facing(dot(normal, eye), agree), 1.0);
  let k = (matter.ior - 1.0) / (matter.ior + 1.0);
  let clear = vec3<f32>(k * k);
  let tinted = mix(clear, matter.color, matter.metal);
  let body = matter.color * ((1.0 - matter.metal) / PI);
  let told = bounced(roughness, seen);
  let kept = 1.0 - told.x;
  let once = clear * (kept - told.y) + told.y;
  let mean = clear + (1.0 - clear) / 21.0;
  let more = once * mean / (1.0 - told.x * mean) * told.x;
  let alpha = roughness * roughness;
  let again = 1.0 + tinted * (told.x / kept);
  return Surface(normal, eye, seen, body, clear, tinted, again, body * (1.0 - once - more), (tinted * (kept - told.y) + told.y) * again, alpha * alpha);
}

// What is sent to the eye for each unit that falls from `light`, to which the surface has a slant of `nl`.
fn reflected(it: Surface, light: vec3<f32>, nl: f32) -> vec3<f32> {
  let half = normalize(light + it.view);
  let nh = clamp(dot(it.normal, half), 0.0, 1.0);
  let vh = dot(it.view, half);
  let d = nh * nh * (it.a2 - 1.0) + 1.0;
  let facets = it.a2 / (PI * d * d);
  let out = nl * sqrt(it.a2 + (1.0 - it.a2) * it.seen * it.seen) + it.seen * sqrt(it.a2 + (1.0 - it.a2) * nl * nl);
  let lobe = facets * 0.5 / max(out, 1e-6);
  return schlick(it.tinted, vh) * it.again * lobe + it.body * (1.0 - schlick(it.clear, vh));
}
