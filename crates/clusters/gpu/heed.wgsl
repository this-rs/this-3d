// Which lamps the pixels of a block heed, in a frame that looks for the shadow of one of them at each pixel (`shade.wgsl`): thirteen of them, those that bring the
// block the most, one after the other. Where more may reach it, the last one is drawn by lot out of all that are left, the likelier the more it brings, and counts for as
// much more as it was unlikely. A pixel takes six. The first ones bring so much that each of the pixels takes them; and of the others some take these and some take those,
// each as often as it brings much, and as often as it is taken seldom it counts as much the more. So on the average all are there. There are eight ways to take them, that
// lie as far apart as they can: pixels beside one another go by another one each, and each of them by another one in the next frame.

@group(1) @binding(0) var<storage, read_write> lamps: array<vec4<u32>>;
@group(1) @binding(1) var depth: texture_depth_2d;
fn lamp_word(at: u32) -> u32 {
  return lamps[at >> 2u][at & 3u];
}
fn lamp_four(at: u32) -> vec4<u32> {
  return lamps[at >> 2u];
}

// Where a pixel is, and what is seen there is across, as far as the pixels beside it tell.
struct Place {
  at: vec3<f32>,
  across: vec3<f32>,
}
fn place_told(pixel: vec2<u32>, deep: f32) -> Place {
  let own = spot_at(vec2<f32>(pixel) + 0.5, deep);
  // The nearer of those on either side of it: the other one may be of something else.
  let last = view.size - 1u;
  let left = pixel - vec2<u32>(min(pixel.x, 1u), 0u);
  let right = vec2<u32>(min(pixel.x + 1u, last.x), pixel.y);
  let up = pixel - vec2<u32>(0u, min(pixel.y, 1u));
  let down = vec2<u32>(pixel.x, min(pixel.y + 1u, last.y));
  let d = vec4<f32>(textureLoad(depth, left, 0), textureLoad(depth, right, 0), textureLoad(depth, up, 0), textureLoad(depth, down, 0));
  let off = abs(d - deep) + select(vec4<f32>(0.0), vec4<f32>(1.0), vec4<bool>(all(left == pixel), all(right == pixel), all(up == pixel), all(down == pixel)));
  let x = select(spot_at(vec2<f32>(right) + 0.5, max(d.y, 1e-9)) - own, own - spot_at(vec2<f32>(left) + 0.5, max(d.x, 1e-9)), off.x < off.y);
  let y = select(spot_at(vec2<f32>(down) + 0.5, max(d.w, 1e-9)) - own, own - spot_at(vec2<f32>(up) + 0.5, max(d.z, 1e-9)), off.z < off.w);
  let out = cross(y, x);
  let long = length(out);
  return Place(own, select(vec3<f32>(0.0), out / long, long > 0.0));
}
// What a lamp would bring to a place that faces it if it shone all around; and what it does bring to one. Where its cone ends may go through the block, and what looks
// away from it may have bumps that do not: that counts a little as well.
fn brings_at_most(lamp: Lamp, far: f32) -> f32 {
  let near = min(far / lamp.reach, 1.0);
  let end = 1.0 - near * near * near * near;
  return end * end / max(pow(far, lamp.decay), 0.01);
}
fn brings(lamp: Lamp, place: Place) -> f32 {
  let way = lamp.at - place.at;
  let far = max(length(way), 1e-4);
  return max(sent(lamp, way, far), 0.1 * brings_at_most(lamp, far)) * max(dot(place.across, way) / far, 0.05);
}

// By how much what may lie between them counts, as a share of what one of them does.
const BETWEEN = 0.4;

@compute @workgroup_size(8, 8)
fn heed(@builtin(global_invocation_id) id: vec3<u32>) {
  let side = side_of_block();
  // Read once by all before some go on alone, for the reason that `follow.wgsl` gives.
  let begun = lamp_word(0u);
  let first = id.xy * side;
  if (any(first >= view.size) || begun == 0u) {
    return;
  }
  // Four of its pixels, others each time.
  let lot = ((id.x * 73u) ^ (id.y * 151u)) + view.count * 5u;
  let half = side / 2u;
  var places: array<Place, 4>;
  var parts: array<u32, 4>;
  var there = vec4<bool>(false);
  var slices = 0u;
  for (var i = 0u; i < 4u; i++) {
    let own = (vec2<u32>(lot, lot / half) + vec2<u32>(i * 3u, i * 5u)) % half;
    let pixel = min(first + vec2<u32>(i & 1u, i >> 1u) * half + own, view.size - 1u);
    let deep = textureLoad(depth, pixel, 0);
    if (deep > 0.0) {
      places[i] = place_told(pixel, deep);
      parts[i] = part_at(part_of(vec2<f32>(pixel) + 0.5, deep));
      there[i] = true;
      slices |= 1u << slice_of(view.near / deep);
    }
  }
  // What lies between these four may be nearer to a lamp than any of them, anywhere along the view as far as it was looked at.
  let ahead = way_of(vec2<f32>(first) + f32(half));
  let from_ = far_of(countTrailingZeros(slices));
  let until = far_of(32u - countLeadingZeros(slices));
  let guesses = guesses_at(id.xy);
  // From the one that brings the most on; and of what had no room, all together, and the one that was drawn.
  var who: array<u32, HEEDED>;
  var much: array<f32, HEEDED>;
  var many = 0u;
  var left = 0.0;
  var stands = 0xffffffffu;
  var own_stands = 1.0;
  var luck = fract(0.5 + f32(lot % 65536u) * 0.7548776662);
  for (var w = 0u; w * 32u < lamp_count(); w++) {
    var bits = 0u;
    for (var i = 0u; i < 4u; i++) {
      if (there[i]) {
        bits |= lamp_word(parts[i] + w);
      }
    }
    while (bits != 0u) {
      let k = w * 32u + countTrailingZeros(bits);
      bits &= bits - 1u;
      let lamp = lamp_of(k);
      let off = lamp.at - view.eye;
      let nearest = ahead * clamp(dot(off, ahead) / dot(ahead, ahead), from_, until);
      var sum = BETWEEN * brings_at_most(lamp, max(distance(off, nearest), 1e-4));
      for (var i = 0u; i < 4u; i++) {
        if (there[i]) {
          sum += brings(lamp, places[i]);
        }
      }
      let guess = ((lamp_word(guesses + (k >> 2u)) >> (8u * (k & 3u))) & 255u) * 63u;
      var one = k | (((guess + 127u) / 255u) << 10u);
      var own = sum * dot(lamp.light, vec3<f32>(0.2126, 0.7152, 0.0722)) * (0.15 + f32(guess) / 19000.0);
      if (!(own > 0.0)) {
        continue;
      }
      // Those that bring less make place for it, one after the other; the last one goes to the others where there is none.
      for (var i = 0u; i < HEEDED - 1u; i++) {
        if (i == many) {
          who[i] = one;
          much[i] = own;
          many++;
          own = 0.0;
          break;
        }
        if (own > much[i]) {
          let last = who[i];
          let last_much = much[i];
          who[i] = one;
          much[i] = own;
          one = last;
          own = last_much;
        }
      }
      if (own > 0.0) {
        left += own;
        let at = luck * left;
        if (at < own) {
          stands = one;
          own_stands = own;
          luck = at / own;
        } else {
          luck = (at - own) / max(left - own, 1e-30);
        }
      }
    }
  }
  if (stands != 0xffffffffu) {
    who[many] = stands;
    much[many] = left;
    many++;
  }
  // Which ones are taken in any case: as long as one is as much as each that is taken of those from it on would have to stand for.
  var rest = 0.0;
  for (var i = 0u; i < many; i++) {
    rest += much[i];
  }
  var sure = 0u;
  for (; sure < min(many, TAKEN); sure++) {
    if (many > TAKEN && much[sure] * f32(TAKEN - sure) < rest) {
      break;
    }
    rest = max(rest - much[sure], 0.0);
  }
  let to = heeded_at(id.xy);
  let each = rest / f32(max(TAKEN - sure, 1u));
  var told: array<vec4<u32>, 4>;
  for (var i = 0u; i < many; i++) {
    let counts = select(1.0, each / much[i], i >= sure) * select(1.0, left / own_stands, i == HEEDED - 1u);
    told[i >> 2u][i & 3u] = who[i] | (pack2x16float(vec2<f32>(0.0, min(counts, 60000.0))) & 0xffff0000u);
  }
  lamps[to >> 2u] = vec4<u32>(slices, many, sure, 0u);
  for (var i = 0u; i < 4u; i++) {
    lamps[(to >> 2u) + 3u + i] = told[i];
  }
  // The eight ways, as steps along all that is not sure.
  var ways: array<vec4<u32>, 2>;
  let begins = fract(luck + 0.37);
  for (var h = 0u; h < WAYS_TO_TAKE; h++) {
    var hand = 0xffffffffu;
    for (var i = 0u; i < sure; i++) {
      hand ^= (15u ^ i) << (4u * i);
    }
    if (many > sure) {
      var next = (f32(h) + begins) / f32(WAYS_TO_TAKE) * each;
      var e = sure;
      var until = much[e];
      for (var i = sure; i < TAKEN; i++) {
        while (e + 1u < many && until <= next) {
          e++;
          until += much[e];
        }
        hand ^= (15u ^ e) << (4u * i);
        next += each;
      }
    }
    ways[h >> 2u][h & 3u] = hand;
  }
  lamps[(to >> 2u) + 1u] = ways[0];
  lamps[(to >> 2u) + 2u] = ways[1];
}
