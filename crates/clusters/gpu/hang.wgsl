// Pages that have come, put as whoever looks at them finds them: four numbers to a texel, and beside them the same half as fine, each texel
// the mean of four. They are written row after row for a copy into the textures that they hang in (`hang` in `frame.json`).

@group(1) @binding(0) var arrived: texture_2d<f32>;
@group(1) @binding(1) var<storage, read_write> laid: array<u32>;

const WIDE_ = 144u;
const ONE = 78336u;
const BUMPS = 27648u;
const HALF_COLORS = 55296u;
const HALF_BUMPS = 64512u;
const HOLLOWS = 73728u;

fn light_told(c: vec3<f32>) -> vec3<f32> {
  return select(pow((c + 0.055) / 1.055, vec3<f32>(2.4)), c / 12.92, c <= vec3<f32>(0.04045));
}
fn told_light(c: vec3<f32>) -> vec3<f32> {
  return select(1.055 * pow(max(c, vec3<f32>(1e-9)), vec3<f32>(1.0 / 2.4)) - 0.055, c * 12.92, c <= vec3<f32>(0.0031308));
}
struct Three {
  color: vec3<f32>,
  lean: vec3<f32>,
  more: vec3<f32>,
}
fn three_at(at: vec2<u32>, page: u32) -> Three {
  let y = page * WIDE_ + at.y;
  return Three(textureLoad(arrived, vec2<u32>(at.x, y), 0).rgb, textureLoad(arrived, vec2<u32>(WIDE_ + at.x, y), 0).rgb, textureLoad(arrived, vec2<u32>(2u * WIDE_ + at.x, y), 0).rgb);
}

// Which way it leans, as long as the bumps agree that are too small for it: of such ways there is a mean.
fn leaning_of(own: Three) -> vec3<f32> {
  let n = own.lean.xy * 2.0 - 1.0;
  return own.more.z * vec3<f32>(n, sqrt(max(1.0 - dot(n, n), 0.0)));
}
fn bump_told(way: vec3<f32>, rough: f32) -> u32 {
  let long = max(length(way), 1e-6);
  return pack4x8unorm(vec4<f32>(way.xy / long * 0.5 + 0.5, long, rough));
}

@compute @workgroup_size(8, 8)
fn lay_out(@builtin(global_invocation_id) id: vec3<u32>) {
  let first = ONE * id.z;
  let own = three_at(id.xy, id.z);
  let at = id.y * 192u + id.x;
  laid[first + at] = pack4x8unorm(vec4<f32>(own.color, own.more.x));
  laid[first + BUMPS + at] = pack4x8unorm(vec4<f32>(own.lean.xy, own.more.z, own.lean.z));
  if (any((id.xy & vec2<u32>(1u)) != vec2<u32>(0u))) {
    return;
  }
  var color = vec3<f32>(0.0);
  var metal = 0.0;
  var lean = vec3<f32>(0.0);
  var slopes = 0.0;
  for (var k = 0u; k < 4u; k++) {
    let one = three_at(id.xy + vec2<u32>(k & 1u, k >> 1u), id.z);
    color += 0.25 * light_told(one.color);
    metal += 0.25 * one.more.x;
    lean += 0.25 * leaning_of(one);
    slopes += 0.25 * one.lean.z * one.lean.z * one.lean.z * one.lean.z;
  }
  let half = id.xy / 2u;
  laid[first + HALF_COLORS + half.y * 128u + half.x] = pack4x8unorm(vec4<f32>(told_light(color), metal));
  laid[first + HALF_BUMPS + half.y * 128u + half.x] = bump_told(lean, sqrt(sqrt(slopes)));
  // How much light from all around gets there is told half as fine and no finer, four texels to a word.
  if ((half.x & 3u) == 0u) {
    var four_ = vec4<f32>(0.0);
    for (var k = 0u; k < 16u; k++) {
      four_[k >> 2u] += 0.25 * textureLoad(arrived, vec2<u32>(2u * WIDE_ + id.x + 2u * (k >> 2u) + (k & 1u), id.z * WIDE_ + id.y + ((k >> 1u) & 1u)), 0).y;
    }
    laid[first + HOLLOWS + half.y * 64u + half.x / 4u] = pack4x8unorm(four_);
  }
}
