@group(1) @binding(0) var light: texture_2d<f32>;
@group(1) @binding(1) var smoothly: sampler;
@group(1) @binding(2) var<storage, read_write> eye: Eye;

@compute @workgroup_size(64)
fn look(@builtin(global_invocation_id) id: vec3<u32>) {
  let own = id.x;
  if (own >= CELLS) {
    return;
  }
  var sum = vec3<f32>(0.0);
  for (var k = 0u; k < 36u; k++) {
    let at = vec2<f32>(vec2<u32>(own % ACROSS, own / ACROSS)) + (vec2<f32>(vec2<u32>(k % 6u, k / 6u)) + 0.5) / 6.0;
    // (Of a single frame a pixel may have less than nothing: see `steady.wgsl`.)
    sum += clamp(textureSampleLevel(light, smoothly, at / vec2<f32>(f32(ACROSS), f32(DOWN)), 0.0).rgb, vec3<f32>(0.0), vec3<f32>(6e4));
  }
  sum /= 36.0;
  eye.cells[own] = vec4<f32>(sum, log2(max(dot(sum, vec3<f32>(0.2126, 0.7152, 0.0722)), 1e-6)));
}

// A lens scatters light as far as its picture goes, less and less: near, farther and all over it, each by a curve that falls by as much
// at each step, once there and once back, and all again so that it is round.
const FAR = vec3<f32>(2.0, 7.0, 24.0);
const MUCH = vec3<f32>(0.5, 0.3, 0.2);
var<private> lane: array<mat3x3<f32>, 160>;
fn spread_along(many: u32, long: vec3<f32>) {
  let kept = exp(-1.4142 / long);
  let falls = mat3x3<f32>(vec3<f32>(kept.x), vec3<f32>(kept.y), vec3<f32>(kept.z));
  for (var turn = 0u; turn < 4u; turn++) {
    var last = lane[select(0u, many - 1u, turn % 2u == 1u)];
    for (var k = 0u; k < many; k++) {
      let at = select(k, many - 1u - k, turn % 2u == 1u);
      for (var i = 0u; i < 3u; i++) {
        last[i] = mix(lane[at][i], last[i], falls[i]);
      }
      lane[at] = last;
    }
  }
}
@compute @workgroup_size(1)
fn spill_down(@builtin(global_invocation_id) id: vec3<u32>) {
  for (var y = 0u; y < DOWN; y++) {
    let own = eye.cells[y * ACROSS + id.x].rgb;
    lane[y] = mat3x3<f32>(own, own, own);
  }
  spread_along(DOWN, FAR);
  for (var y = 0u; y < DOWN; y++) {
    for (var i = 0u; i < 3u; i++) {
      eye.cells[(i + 1u) * CELLS + y * ACROSS + id.x] = vec4<f32>(lane[y][i], 0.0);
    }
  }
}
@compute @workgroup_size(1)
fn spill_across(@builtin(global_invocation_id) id: vec3<u32>) {
  let row = CELLS + id.x * ACROSS;
  for (var x = 0u; x < ACROSS; x++) {
    lane[x] = mat3x3<f32>(eye.cells[row + x].rgb, eye.cells[row + CELLS + x].rgb, eye.cells[row + 2u * CELLS + x].rgb);
  }
  // (A cell is not as wide as it is high, unless the screen is.)
  spread_along(ACROSS, FAR * f32(view.outer.y) * f32(ACROSS) / (f32(view.outer.x) * f32(DOWN)));
  for (var x = 0u; x < ACROSS; x++) {
    eye.cells[row + x] = vec4<f32>(lane[x] * MUCH, 0.0);
  }
}

// How bright what is middling becomes, and how far the colour of the light is taken for white: not all the way, or a fire would no longer be warm.
const MIDDLING = 0.15;
const TRUST = 0.66;
@compute @workgroup_size(1)
fn open_lens() {
  // What is in the middle counts for more, and where there is nothing for nothing: beside a lamp or a planet the night is black, and is to be.
  var most = -1e9;
  for (var k = 0u; k < CELLS; k++) {
    most = max(most, eye.cells[k].a);
  }
  var sum = vec2<f32>(0.0);
  for (var k = 0u; k < CELLS; k++) {
    let at = (vec2<f32>(vec2<u32>(k % ACROSS, k / ACROSS)) + 0.5) / vec2<f32>(f32(ACROSS), f32(DOWN)) - 0.5;
    let own = eye.cells[k].a;
    sum += vec2<f32>(own, 1.0) * exp(-3.0 * dot(at, at)) * smoothstep(-15.0, -11.0, own - most);
  }
  let middle = sum.x / sum.y;
  var of_light = vec3<f32>(0.0);
  for (var k = 0u; k < CELLS; k++) {
    let own = eye.cells[k];
    of_light += own.rgb * exp2(-own.a) * smoothstep(-4.0, 0.0, own.a - middle) * smoothstep(5.0, 2.0, own.a - middle);
  }
  // Every light that shines by its heat is somewhere between red and blue, and on no other way: what is green is a meadow, and no lamp.
  let warm = clamp(sqrt(max(of_light.r, 1e-6) / max(of_light.b, 1e-6)), 0.7, 5.0);
  // (Of what glows at 2700 to 5000 degrees red is to green as the 0.8th power of this, and green to blue as the 1.2th.)
  let white = vec3<f32>(pow(warm, -0.8 * TRUST), 1.0, pow(warm, 1.2 * TRUST));
  let light_ = vec3<f32>(pow(warm, 0.8), 1.0, pow(warm, -1.2));
  let weigh = vec3<f32>(0.2126, 0.7152, 0.0722);
  let gain = white * (dot(light_, weigh) / dot(light_ * white, weigh)) * MIDDLING * exp2(-middle);
  // At first sight at once, and then as an eye does: by a little in each frame.
  let goes_on = (view.flags & KNOWN) != 0u && eye.long > 0.0 && eye.frame.x + 1u == view.count;
  let long = select(1.0, eye.long + 1.0, goes_on);
  eye.gain = exp2(mix(log2(max(eye.gain, vec3<f32>(1e-9))), log2(max(gain, vec3<f32>(1e-9))), max(1.0 / long, 0.04)));
  eye.long = long;
  eye.frame.x = view.count;
}
