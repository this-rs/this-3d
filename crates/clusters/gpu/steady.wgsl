// The picture over time. Each frame looks at the world from a place within the pixel that is not that of the frame before; what
// was seen before is looked for where it was, and mixed with what is seen now: after a while a pixel has seen many places.

@group(1) @binding(0) var light: texture_2d<f32>;
@group(1) @binding(1) var moved: texture_2d<f32>;
@group(1) @binding(2) var depth: texture_depth_2d;
@group(1) @binding(3) var past: texture_2d<f32>;
@group(1) @binding(4) var smoothly: sampler;
@group(1) @binding(5) var lit: texture_2d<f32>;
@group(1) @binding(6) var was: texture_2d<f32>;

// For how many frames at the most, where nothing moves, and where something does: what goes on is looked up between its pixels each
// time, and gets softer by it.
const LONGEST = 32.0;
const PASSING = 5.0;

@vertex
fn whole(@builtin(vertex_index) k: u32) -> @builtin(position) vec4<f32> {
  return vec4<f32>(f32(k & 1u) * 4.0 - 1.0, f32(k >> 1u) * 4.0 - 1.0, 0.0, 1.0);
}

// The past between its pixels, by the cubic of Catmull and Rom, that does not blur what is looked up again and again.
fn looked_up(uv: vec2<f32>) -> vec4<f32> {
  let size = vec2<f32>(view.outer);
  let at = uv * size;
  let one = floor(at - 0.5) + 0.5;
  let f = at - one;
  let w0 = f * (-0.5 + f * (1.0 - 0.5 * f));
  let w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
  let w2 = f * (0.5 + f * (2.0 - 1.5 * f));
  let w3 = f * f * (-0.5 + 0.5 * f);
  let w12 = w1 + w2;
  let p0 = (one - 1.0) / size;
  let p3 = (one + 2.0) / size;
  let p12 = (one + w2 / w12) / size;
  var sum = textureSampleLevel(past, smoothly, vec2<f32>(p12.x, p0.y), 0.0) * w12.x * w0.y;
  sum += textureSampleLevel(past, smoothly, vec2<f32>(p0.x, p12.y), 0.0) * w0.x * w12.y;
  sum += textureSampleLevel(past, smoothly, p12, 0.0) * w12.x * w12.y;
  sum += textureSampleLevel(past, smoothly, vec2<f32>(p3.x, p12.y), 0.0) * w3.x * w12.y;
  sum += textureSampleLevel(past, smoothly, vec2<f32>(p12.x, p3.y), 0.0) * w12.x * w3.y;
  // The four corners weigh next to nothing.
  let all = w12.x * w0.y + w0.x * w12.y + w12.x * w12.y + w3.x * w12.y + w12.x * w3.y;
  return max(sum / all, vec4<f32>(0.0));
}

// How much of the sun gets to what is a pixel around a place, of three by three that were looked at.
fn part_of_it(where_: texture_2d<f32>, pixel: vec2<i32>, place: vec2<f32>, put_: vec2<f32>) -> vec2<f32> {
  let share = clamp(1.5 - abs(vec2<f32>(pixel) + 0.5 - put_ - place), vec2<f32>(0.0), vec2<f32>(1.0));
  return vec2<f32>(textureLoad(where_, clamp(pixel, vec2<i32>(0), vec2<i32>(view.size) - 1), 0).x, 1.0) * share.x * share.y;
}
fn around(where_: texture_2d<f32>, place: vec2<f32>, put_: vec2<f32>) -> f32 {
  let middle = vec2<i32>(floor(place + put_));
  let sum = part_of_it(where_, middle + vec2<i32>(-1, -1), place, put_) + part_of_it(where_, middle + vec2<i32>(0, -1), place, put_)
    + part_of_it(where_, middle + vec2<i32>(1, -1), place, put_) + part_of_it(where_, middle + vec2<i32>(-1, 0), place, put_)
    + part_of_it(where_, middle, place, put_) + part_of_it(where_, middle + vec2<i32>(1, 0), place, put_)
    + part_of_it(where_, middle + vec2<i32>(-1, 1), place, put_) + part_of_it(where_, middle + vec2<i32>(0, 1), place, put_)
    + part_of_it(where_, middle + vec2<i32>(1, 1), place, put_);
  return sum.x / sum.y;
}

// What was seen before of what is seen here now, and for how many frames; less than none, where nobody has seen it.
fn seen_before(uv: vec2<f32>, place: vec2<f32>, own_: vec2<i32>, around_: Around) -> vec4<f32> {
  let inner = vec2<f32>(view.size);
  let then_ = uv - around_.motion;
  if (any(then_ <= vec2<f32>(0.0)) || any(then_ >= vec2<f32>(1.0)) || (view.flags & KNOWN) == 0u) {
    return vec4<f32>(-1.0);
  }
  let old = looked_up(then_);
  // It is believed as far as it could be among what is seen around it now.
  let speed = length(around_.motion * vec2<f32>(view.outer));
  let half = around_.spread * mix(2.5, 1.0, clamp(speed, 0.0, 1.0)) + 1e-4;
  let away = apart(nearer(old.rgb)) - around_.mean;
  let ratio = max(max(abs(away.x) / half.x, abs(away.y) / half.y), max(abs(away.z) / half.z, 1.0));
  // How many frames it has been seen for; the more of it was not believed, the fewer.
  var long = min(old.a, mix(LONGEST, PASSING, clamp(4.0 * speed, 0.0, 1.0))) / ratio;
  // A shadow that goes on over what stands still does not move with it: where something moved in the way of a light, an edge that was
  // not there before is another one, and one that is still there has gone on by a little.
  if (textureLoad(lit, own_, 0).y > 0.0) {
    let share = around(lit, place, view.aside.xy);
    let before = around(was, then_ * inner, view.aside.zw);
    long = min(long, mix(LONGEST, PASSING, smoothstep(0.0, 0.1, share * (1.0 - share) + abs(share - before))));
    long *= 1.0 - smoothstep(0.1, 0.3, abs(share - before));
  }
  return vec4<f32>(together(around_.mean + away / ratio), long);
}
// Where a pixel of the screen is among the places that this frame looked at: one of these stands for its middle, less where it was
// put. And how much of the place that a pixel stands for the one that is drawn covers: all, if both are as large.
fn place_in(uv: vec2<f32>) -> vec2<f32> {
  return uv * vec2<f32>(view.size);
}
fn pixel_of(place: vec2<f32>) -> vec2<i32> {
  return clamp(vec2<i32>(floor(place + view.aside.xy)), vec2<i32>(0), vec2<i32>(view.size) - 1);
}
fn beside_of(own_: vec2<i32>, place: vec2<f32>) -> f32 {
  let off = abs(vec2<f32>(own_) + 0.5 - view.aside.xy - place) * f32(view.outer.x) / f32(view.size.x);
  return clamp(2.0 - 2.0 * max(off.x, off.y), 0.1, 1.0);
}

// What a frame keeps for the next one, with for how many frames it has been seen; and the colours of it that the screen shows.
struct Kept {
  @location(0) steady: vec4<f32>,
  @location(1) screen: vec4<f32>,
}
// Of a single frame a pixel may have less than nothing: what a lamp was thought to bring there and does not (`shade.wgsl`). All frames together
// have not.
fn kept_as(told: vec3<f32>, long: f32, uv: vec2<f32>) -> Kept {
  let light = max(told, vec3<f32>(0.0));
  return Kept(vec4<f32>(light, long), shown(light, uv));
}

@fragment
fn steady(@builtin(position) at: vec4<f32>) -> Kept {
  let uv = at.xy / vec2<f32>(view.outer);
  let place = place_in(uv);
  if ((view.flags & STEADY) == 0u) {
    return kept_as(textureLoad(light, vec2<i32>(place), 0).rgb, 0.0, uv);
  }
  let own_ = pixel_of(place);
  let nine = nine_around(vec2<i32>(floor(place + view.aside.xy)), place);
  let kept = seen_before(uv, place, own_, told_by(nine, own_));
  // What nobody has seen before is smoothed by what is beside it; later each of many places tells of itself.
  let smoothed = nine.sum.rgb / nine.sum.a;
  if (kept.a < 0.0) {
    return kept_as(back(smoothed), 1.0, uv);
  }
  let beside = beside_of(own_, place);
  let now = mix(smoothed, nearer(textureLoad(light, own_, 0).rgb), clamp(kept.a * 0.5 - 0.5, 0.0, 1.0));
  return kept_as(back(mix(kept.rgb, now, beside / (kept.a + beside))), kept.a + beside, uv);
}

// The same where the screen has more pixels than are drawn: several of them look at the same nine, which `around.wgsl` has asked for
// them all. Only what nobody has seen for long is smoothed.
@group(1) @binding(7) var mean: texture_2d<f32>;
@group(1) @binding(8) var spread: texture_2d<f32>;
@fragment
fn steady_of_fewer(@builtin(position) at: vec4<f32>) -> Kept {
  let uv = at.xy / vec2<f32>(view.outer);
  let place = place_in(uv);
  if ((view.flags & STEADY) == 0u) {
    return kept_as(textureLoad(light, vec2<i32>(place), 0).rgb, 0.0, uv);
  }
  let own_ = pixel_of(place);
  let told_mean = textureLoad(mean, own_, 0);
  let told_spread = textureLoad(spread, own_, 0);
  let kept = seen_before(uv, place, own_, Around(told_mean.xyz, told_spread.xyz, vec2<f32>(told_mean.w, told_spread.w)));
  var now = nearer(textureLoad(light, own_, 0).rgb);
  if (kept.a < 3.0) {
    let nine = nine_around(own_, place);
    let smoothed = nine.sum.rgb / nine.sum.a;
    if (kept.a < 0.0) {
      return kept_as(back(smoothed), 1.0, uv);
    }
    now = mix(smoothed, now, clamp(kept.a * 0.5 - 0.5, 0.0, 1.0));
  }
  let beside = beside_of(own_, place);
  return kept_as(back(mix(kept.rgb, now, beside / (kept.a + beside))), kept.a + beside, uv);
}
