// Pages of pictures that have come, as they are written down (`crates/clusters/src/waves.rs`), are opened: each row of blocks of each plane
// by one invocation, that reads how high its waves are, each number as long as those before it say, and puts the texels together from
// them, in 16 bits each. Before the pages comes of each of them where it begins and ends in `arrived`, which one it is, on which square it
// hangs from now on, and which one hung there before.

@group(1) @binding(0) var<storage, read> arrived: array<u32>;
@group(1) @binding(1) var<storage, read_write> planes: array<u32>;
@group(1) @binding(2) var<storage, read_write> leaves: array<u32>;
// Which of them is the first of those that are opened together.
@group(1) @binding(3) var<uniform> turn_: vec4<u32>;

const ROWS = 153u;
const HOLLOW = 8u;
const PLANE = 10368u;
const PAGE = 85536u;
const HEAD_ = 12u;
const PARTS = 64.0;
const ONES = 14u;
const NOBODY = 0xffffffffu;

var<private> last_word: u32;
var<private> bit: u32;
var<private> waves: array<vec4<f32>, 16>;

fn long_of(x: u32) -> u32 {
  return firstLeadingBit(max(x, 1u));
}
fn less(x: u32, by: u32) -> u32 {
  return x - min(x, by);
}
// The bits from here on, the lowest first.
fn ahead() -> u32 {
  let word = bit >> 5u;
  let off = bit & 31u;
  let low = arrived[min(word, last_word)];
  let high = arrived[min(word + 1u, last_word)];
  return select((low >> off) | (high << (32u - off)), low, off == 0u);
}
// A number: its upper part by as many ones and a nought, its lower `long` bits as they are; or, after fourteen ones, 16 bits.
fn next_number(long: u32) -> u32 {
  let own = ahead();
  let ones = firstTrailingBit(~own);
  if (ones >= ONES) {
    bit += ONES + 16u;
    return (own >> ONES) & 0xffffu;
  }
  bit += ones + 1u + long;
  return (ones << long) | extractBits(own, ones + 1u, long);
}
// Where the waves of a block come one after the other: by how fast they go, across and down together.
fn place(k: u32) -> vec2<u32> {
  let at = select(63u - k, k, k < 36u);
  let row = u32((sqrt(f32(8u * at + 1u)) - 1.0) * 0.5 + 0.001);
  let across = at - row * (row + 1u) / 2u;
  let own = vec2<u32>(across, row - across);
  return select(vec2<u32>(7u) - own, own, k < 36u);
}
// How coarse the numbers of a plane are, and what is taken for nothing.
fn coarse(plane: u32) -> f32 {
  switch plane {
    case 1u: { return 2.0; }
    case 2u, 3u, 6u, 7u: { return 1.5; }
    default: { return 1.0; }
  }
}
fn told(x: vec4<f32>) -> vec2<u32> {
  let own = vec4<u32>(clamp((x + 512.0) * PARTS + 0.5, vec4<f32>(0.0), vec4<f32>(65535.0)));
  return own.xz | (own.yw << vec2<u32>(16u));
}

// The waves of a line of eight: of the even ones the two halves are the same, one in a mirror; and of the odd ones less than nothing there.
const EVEN = mat4x4<f32>(
  0.35355339, 0.35355339, 0.35355339, 0.35355339,
  0.46193977, 0.19134172, -0.19134172, -0.46193977,
  0.35355339, -0.35355339, -0.35355339, 0.35355339,
  0.19134172, -0.46193977, 0.46193977, -0.19134172);
const ODD = mat4x4<f32>(
  0.49039264, 0.41573481, 0.27778512, 0.09754516,
  0.41573481, -0.09754516, -0.49039264, -0.27778512,
  0.27778512, -0.49039264, 0.09754516, 0.41573481,
  0.09754516, -0.27778512, 0.41573481, -0.49039264);

// Puts a block together, and tells it from `to` on, of whose plane a row has so many words.
fn put_together(to: u32, wide: u32, middle: f32) {
  var left: array<vec4<f32>, 8>;
  var right: array<vec4<f32>, 8>;
  for (var v = 0u; v < 8u; v++) {
    let even = EVEN * waves[2u * v];
    let odd = ODD * waves[2u * v + 1u];
    left[v] = even + odd;
    right[v] = (even - odd).wzyx;
  }
  let even_left = mat4x4<f32>(left[0], left[2], left[4], left[6]) * transpose(EVEN);
  let odd_left = mat4x4<f32>(left[1], left[3], left[5], left[7]) * transpose(ODD);
  let even_right = mat4x4<f32>(right[0], right[2], right[4], right[6]) * transpose(EVEN);
  let odd_right = mat4x4<f32>(right[1], right[3], right[5], right[7]) * transpose(ODD);
  for (var y = 0u; y < 4u; y++) {
    let up_left = told(even_left[y] + odd_left[y] + middle);
    let up_right = told(even_right[y] + odd_right[y] + middle);
    let down_left = told(even_left[y] - odd_left[y] + middle);
    let down_right = told(even_right[y] - odd_right[y] + middle);
    let up = to + y * wide;
    let down = to + (7u - y) * wide;
    planes[up] = up_left.x;
    planes[up + 1u] = up_left.y;
    planes[up + 2u] = up_right.x;
    planes[up + 3u] = up_right.y;
    planes[down] = down_left.x;
    planes[down + 1u] = down_left.y;
    planes[down + 2u] = down_right.x;
    planes[down + 3u] = down_right.y;
  }
}

@compute @workgroup_size(32)
fn open(@builtin(global_invocation_id) id: vec3<u32>) {
  let page = id.x / ROWS;
  let own = 5u * (turn_.x + page);
  let begins = arrived[own];
  let ends = arrived[own + 1u];
  // After the last one comes one that begins nowhere.
  if (begins == 0u) {
    return;
  }
  let row_of_all = id.x % ROWS;
  if (row_of_all == 0u) {
    // From now on it hangs there, and no longer what hung there before.
    leaves[arrived[own + 2u]] = arrived[own + 3u];
    let gone = arrived[own + 4u];
    if (gone != NOBODY) {
      leaves[gone] = 0u;
    }
  }
  let plane = min(row_of_all / 18u, HOLLOW);
  let row = row_of_all - 18u * plane;
  let many = select(18u, 9u, plane == HOLLOW);
  let wide = 4u * many;
  let to = page * PAGE + plane * PLANE + 8u * wide * row;
  let head = arrived[begins];
  if (((head >> plane) & 1u) == 0u) {
    // The same all over.
    let half = 2u + plane;
    let same = (arrived[begins + (half >> 1u)] >> (16u * (half & 1u))) & 0xffffu;
    for (var k = 0u; k < 8u * wide; k++) {
      planes[to + k] = same | (same << 16u);
    }
    return;
  }
  let half = HEAD_ + 18u * countOneBits(head & ((1u << plane) - 1u)) + row;
  last_word = max(ends, 1u) - 1u;
  bit = 32u * begins + 16u * ((arrived[begins + (half >> 1u)] >> (16u * (half & 1u))) & 0xffffu);
  let step = f32(head >> 16u) / PARTS * coarse(plane);
  let middle = select(128.0, 0.0, plane == 1u || plane == 2u);
  // Sixteen times how far a block is from the one before on the whole, how many waves it has, and how high its first ones are.
  var apart = 64u;
  var several = 128u;
  var first_high = 32u;
  var mean = 0;
  for (var block = 0u; block < many; block++) {
    for (var k = 0u; k < 16u; k++) {
      waves[k] = vec4<f32>(0.0);
    }
    let off = next_number(select(long_of((apart + 8u) >> 4u), 8u, block == 0u));
    if (block > 0u) {
      apart = (apart + 16u * off) >> 1u;
    }
    mean += select(-i32(off >> 1u), i32((off + 1u) >> 1u), (off & 1u) != 0u);
    waves[0].x = f32(mean) * step;
    let there = min(next_number(less(long_of((several * 3u + 32u) >> 6u), 1u)), 63u);
    several = (several + 16u * there) >> 1u;
    var at = 0u;
    var high = first_high;
    for (var left = there; left > 0u; left--) {
      let places = less(63u - at, left);
      if (places > 0u) {
        at += next_number(less(long_of(places), long_of(left + 1u) + 2u));
      }
      at = min(at + 1u, 63u);
      let most = next_number(select(long_of((high * 11u + 128u) >> 8u), 0u, high < 15u));
      let sign = (ahead() & 1u) != 0u;
      bit += 1u;
      high = (high + 16u * most) >> 1u;
      if (left == there) {
        first_high = high;
      }
      let is = place(at);
      let value = f32(most + 1u) * step * (1.0 + f32(is.x + is.y) / 8.0);
      waves[2u * is.y + (is.x & 1u)][is.x >> 1u] = select(value, -value, sign);
    }
    put_together(to + 4u * block, wide, middle);
  }
}
