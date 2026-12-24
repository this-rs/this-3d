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

// Mixed as they are, one place that is a hundred times as bright as those beside it would be all that is seen: what is bright is
// brought nearer to the rest first, and put back at the end.
fn nearer(c: vec3<f32>) -> vec3<f32> {
  return c / (1.0 + 0.25 * max(c.x, max(c.y, c.z)));
}
fn back(c: vec3<f32>) -> vec3<f32> {
  return c / max(1.0 - 0.25 * max(c.x, max(c.y, c.z)), 1e-3);
}
// How bright, and two differences of colour: along these the pixels around one lie closer together.
fn apart(c: vec3<f32>) -> vec3<f32> {
  return vec3<f32>(0.25 * c.x + 0.5 * c.y + 0.25 * c.z, 0.5 * c.x - 0.5 * c.z, -0.25 * c.x + 0.5 * c.y - 0.25 * c.z);
}
fn together(c: vec3<f32>) -> vec3<f32> {
  let t = c.x - c.z;
  return vec3<f32>(t + c.y, c.x + c.z, t - c.y);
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

// What nine pixels tell of themselves: their light by how near they are; the mean of it and of its square, in brightness and differences
// of colour; and which of them is the nearest to the eye.
struct Nine {
  sum: vec4<f32>,
  mean: vec3<f32>,
  square: vec3<f32>,
  nearest: f32,
  from_: vec2<i32>,
}
fn with_one(before: Nine, pixel_: vec2<i32>, place: vec2<f32>) -> Nine {
  var nine = before;
  let pixel = clamp(pixel_, vec2<i32>(0), vec2<i32>(view.size) - 1);
  let c = nearer(textureLoad(light, pixel, 0).rgb);
  let off = vec2<f32>(pixel) + 0.5 - view.aside.xy - place;
  nine.sum += vec4<f32>(c, 1.0) * exp(-2.29 * dot(off, off));
  let told = apart(c);
  nine.mean += told;
  nine.square += told * told;
  // What moves is what is nearest: its edge moves with it.
  let deep = textureLoad(depth, pixel, 0);
  if (deep > nine.nearest) {
    nine.nearest = deep;
    nine.from_ = pixel;
  }
  return nine;
}

@fragment
fn steady(@builtin(position) at: vec4<f32>) -> @location(0) vec4<f32> {
  let inner = vec2<f32>(view.size);
  let uv = at.xy / vec2<f32>(view.outer);
  if ((view.flags & STEADY) == 0u) {
    return vec4<f32>(textureLoad(light, vec2<i32>(uv * inner), 0).rgb, 0.0);
  }
  // Where this is among the places that were looked at in this frame: a pixel of it stands for its middle, less where it was put.
  let place = uv * inner;
  let put_ = view.aside.xy;
  let middle = vec2<i32>(floor(place + put_));
  // One after the other, and not in a loop, for the reason that `shade.wgsl` gives.
  var nine = Nine(vec4<f32>(0.0), vec3<f32>(0.0), vec3<f32>(0.0), -1.0, middle);
  nine = with_one(nine, middle + vec2<i32>(-1, -1), place);
  nine = with_one(nine, middle + vec2<i32>(0, -1), place);
  nine = with_one(nine, middle + vec2<i32>(1, -1), place);
  nine = with_one(nine, middle + vec2<i32>(-1, 0), place);
  nine = with_one(nine, middle, place);
  nine = with_one(nine, middle + vec2<i32>(1, 0), place);
  nine = with_one(nine, middle + vec2<i32>(-1, 1), place);
  nine = with_one(nine, middle + vec2<i32>(0, 1), place);
  nine = with_one(nine, middle + vec2<i32>(1, 1), place);
  // What nobody has seen before is smoothed by what is beside it; later each of many places tells of itself.
  let smoothed = nine.sum.rgb / nine.sum.a;
  // Across a surface each pixel moves as itself: one beside it that is nearer goes further, and what is wrong by a hair is wrong by
  // a pixel after so many frames.
  let own_ = clamp(middle, vec2<i32>(0), vec2<i32>(view.size) - 1);
  let own = nearer(textureLoad(light, own_, 0).rgb);
  // How much of the place that this pixel stands for the one that is drawn covers: all, if both are as large.
  let off = abs(vec2<f32>(own_) + 0.5 - put_ - place) * f32(view.outer.x) / inner.x;
  let beside = clamp(2.0 - 2.0 * max(off.x, off.y), 0.1, 1.0);
  var from_ = nine.from_;
  if (nine.nearest < 1.03 * textureLoad(depth, own_, 0)) {
    from_ = own_;
  }
  let motion = textureLoad(moved, from_, 0).xy;
  let then_ = uv - motion;
  if (any(then_ <= vec2<f32>(0.0)) || any(then_ >= vec2<f32>(1.0)) || (view.flags & KNOWN) == 0u) {
    return vec4<f32>(back(smoothed), 1.0);
  }
  let mean = nine.mean / 9.0;
  let spread = sqrt(max(nine.square / 9.0 - mean * mean, vec3<f32>(0.0)));
  let old = looked_up(then_);
  // What was seen there is believed as far as it could be among what is seen around it now.
  let speed = length(motion * vec2<f32>(view.outer));
  let half = spread * mix(2.5, 1.0, clamp(speed, 0.0, 1.0)) + 1e-4;
  let told = apart(nearer(old.rgb));
  let away = told - mean;
  let ratio = max(max(abs(away.x) / half.x, abs(away.y) / half.y), max(abs(away.z) / half.z, 1.0));
  let kept = together(mean + away / ratio);
  // How many frames it has been seen for; the more of it was not believed, the fewer.
  var long = min(old.a, mix(LONGEST, PASSING, clamp(4.0 * speed, 0.0, 1.0))) / ratio;
  // A shadow that goes on over what stands still does not move with it: where something moved in the way of the sun, an edge that was
  // not there before is another one, and one that is still there has gone on by a little.
  if (textureLoad(lit, own_, 0).y > 0.0) {
    let share = around(lit, place, put_);
    let before = around(was, then_ * inner, view.aside.zw);
    long = min(long, mix(LONGEST, PASSING, smoothstep(0.0, 0.1, share * (1.0 - share) + abs(share - before))));
    long *= 1.0 - smoothstep(0.1, 0.3, abs(share - before));
  }
  let now = mix(smoothed, own, clamp(long * 0.5 - 0.5, 0.0, 1.0));
  return vec4<f32>(back(mix(kept, now, beside / (long + beside))), long + beside);
}
