// The same as blocks that a graphics processor reads as they are, in a third of the room: sixteen texels by two colours and how far each is
// from the one to the other, in sixteen steps (BC7 in its mode 6, the metal beside the colour), and what is told by one number or two by
// two of them and eight steps for each (BC4, BC5).

const PRESSED = 21888u;
var<private> color: array<vec4<f32>, 16>;
var<private> value: array<f32, 16>;

// Seven bits for each of the four numbers of an end, and one that they share.
struct End {
  bits: vec4<u32>,
  last: u32,
}
fn end_of(x: vec4<f32>) -> End {
  let most = vec4<f32>(127.0);
  let even = clamp(round(x * 0.5), vec4<f32>(0.0), most);
  let odd = clamp(round((x - 1.0) * 0.5), vec4<f32>(0.0), most);
  let off_even = 2.0 * even - x;
  let off_odd = 2.0 * odd + 1.0 - x;
  if (dot(off_odd, off_odd) < dot(off_even, off_even)) {
    return End(vec4<u32>(odd), 1u);
  }
  return End(vec4<u32>(even), 0u);
}
// The colours of `color`, along the line on which they lie the furthest from one another.
fn colors_pressed() -> vec4<u32> {
  var mean = vec4<f32>(0.0);
  for (var k = 0u; k < 16u; k++) {
    mean += color[k] / 16.0;
  }
  var apart = mat4x4<f32>();
  for (var k = 0u; k < 16u; k++) {
    let off = color[k] - mean;
    apart += mat4x4<f32>(off * off.x, off * off.y, off * off.z, off * off.w);
  }
  let own = vec4<f32>(apart[0].x, apart[1].y, apart[2].z, apart[3].w);
  let most = max(max(own.x, own.y), max(own.z, own.w));
  var way = select(select(select(apart[3], apart[2], own.z == most), apart[1], own.y == most), apart[0], own.x == most);
  for (var k = 0u; k < 3u; k++) {
    way = apart * (way / max(max(max(abs(way.x), abs(way.y)), max(abs(way.z), abs(way.w))), 1e-9));
  }
  way /= max(length(way), 1e-9);
  var low = 0.0;
  var high = 0.0;
  for (var k = 0u; k < 16u; k++) {
    let at = dot(color[k] - mean, way);
    low = min(low, at);
    high = max(high, at);
  }
  var a = end_of(clamp(mean + low * way, vec4<f32>(0.0), vec4<f32>(255.0)));
  var b = end_of(clamp(mean + high * way, vec4<f32>(0.0), vec4<f32>(255.0)));
  var first = vec4<f32>(2u * a.bits + a.last);
  var line = vec4<f32>(2u * b.bits + b.last) - first;
  // The first texel is in the first half of it: one bit of it is not told.
  if (dot(color[0] - first, line) > 0.5 * dot(line, line)) {
    let other = a;
    a = b;
    b = other;
    first += line;
    line = -line;
  }
  line *= 15.0 / max(dot(line, line), 1e-9);
  var steps = vec2<u32>(0u);
  for (var k = 0u; k < 16u; k++) {
    let step = min(u32(clamp(dot(color[k] - first, line) + 0.5, 0.0, 15.0)), select(15u, 7u, k == 0u));
    if (k == 0u) {
      steps.x = b.last | (step << 1u);
    } else {
      steps[k >> 3u] |= step << (4u * (k & 7u));
    }
  }
  let p = a.bits;
  let q = b.bits;
  return vec4<u32>(64u | (p.x << 7u) | (q.x << 14u) | (p.y << 21u) | (q.y << 28u),
    (q.y >> 4u) | (p.z << 3u) | (q.z << 10u) | (p.w << 17u) | (q.w << 24u) | (a.last << 31u), steps.x, steps.y);
}
fn values_pressed() -> vec2<u32> {
  var low = value[0];
  var high = value[0];
  for (var k = 1u; k < 16u; k++) {
    low = min(low, value[k]);
    high = max(high, value[k]);
  }
  low = round(low);
  high = round(high);
  var out = vec2<u32>(u32(high) | (u32(low) << 8u), 0u);
  if (high == low) {
    return out;
  }
  for (var k = 0u; k < 16u; k++) {
    let step = u32(clamp((high - value[k]) * 7.0 / (high - low) + 0.5, 0.0, 7.0));
    // The two ends come first, and then what is between them.
    let own = select(select(step + 1u, 1u, step == 7u), 0u, step == 0u);
    let at = 16u + 3u * k;
    if (at < 32u) {
      out.x |= own << at;
      if (at == 31u) {
        out.y |= own >> 1u;
      }
    } else {
      out.y |= own << (at - 32u);
    }
  }
  return out;
}
fn values_of(at: u32, wide: u32) -> vec2<u32> {
  for (var y = 0u; y < 4u; y++) {
    let own = clamp(four(at + y * wide), vec4<f32>(0.0), vec4<f32>(255.0));
    value[4u * y] = own.x;
    value[4u * y + 1u] = own.y;
    value[4u * y + 2u] = own.z;
    value[4u * y + 3u] = own.w;
  }
  return values_pressed();
}
@compute @workgroup_size(6, 6)
fn press(@builtin(global_invocation_id) id: vec3<u32>) {
  let page = id.z * PAGE;
  let at = page + 288u * id.y + 2u * id.x;
  for (var y = 0u; y < 4u; y++) {
    let own = colored(at + 72u * y);
    let metal = clamp(four(at + 72u * y + 3u * PLANE), vec4<f32>(0.0), vec4<f32>(255.0));
    for (var x = 0u; x < 4u; x++) {
      color[4u * y + x] = vec4<f32>(own[x], metal[x]);
    }
  }
  let to = id.z * PRESSED + 192u * id.y + 4u * id.x;
  let colors = colors_pressed();
  let lean = vec4<u32>(values_of(at + 4u * PLANE, 72u), values_of(at + 5u * PLANE, 72u));
  let grain = vec4<u32>(values_of(at + 6u * PLANE, 72u), values_of(at + 7u * PLANE, 72u));
  for (var k = 0u; k < 4u; k++) {
    laid[to + k] = colors[k];
    laid[to + 6912u + k] = lean[k];
    laid[to + 13824u + k] = grain[k];
  }
  if (((id.x | id.y) & 1u) == 0u) {
    // Half as fine: what four of these blocks have between them.
    let hollow = values_of(page + 8u * PLANE + 72u * id.y + id.x, 36u);
    let own = id.z * PRESSED + 20736u + 32u * id.y + id.x;
    laid[own] = hollow.x;
    laid[own + 1u] = hollow.y;
  }
}
