// What the pixels around one tell: for whoever has `light`, `moved` and `depth`.

// Mixed as they are, one place that is a hundred times as bright as those beside it would be all that is seen: what is bright is
// brought nearer to the rest first, and put back at the end.
fn nearer(c: vec3<f32>) -> vec3<f32> {
  return c / (1.0 + 0.25 * max(max(c.x, max(c.y, c.z)), 0.0));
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
// One after the other, and not in a loop, for the reason that `shade.wgsl` gives.
fn nine_around(middle: vec2<i32>, place: vec2<f32>) -> Nine {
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
  return nine;
}
// The mean of nine, how far they are apart, and which way what is seen there has gone. Across a surface each pixel moves as itself:
// one beside it that is nearer goes further, and what is wrong by a hair is wrong by a pixel after so many frames.
struct Around {
  mean: vec3<f32>,
  spread: vec3<f32>,
  motion: vec2<f32>,
}
fn told_by(nine: Nine, own: vec2<i32>) -> Around {
  var from_ = nine.from_;
  if (nine.nearest < 1.03 * textureLoad(depth, own, 0)) {
    from_ = own;
  }
  let mean = nine.mean / 9.0;
  return Around(mean, sqrt(max(nine.square / 9.0 - mean * mean, vec3<f32>(0.0))), textureLoad(moved, from_, 0).xy);
}
