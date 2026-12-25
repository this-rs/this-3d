// From where light came to a block of tiles, by the ways of this frame and those before it: the next ones go there more often.

@group(1) @binding(0) var<storage, read_write> glow: array<vec4<u32>>;
fn glow_four(at: u32) -> vec4<u32> {
  return glow[at >> 2u];
}
fn glow_word(at: u32) -> u32 {
  return glow[at >> 2u][at & 3u];
}
fn put_four(at: u32, v: vec4<u32>) {
  glow[at >> 2u] = v;
}

// From how many ways one is known at the most: what came long ago is forgotten.
const LATELY = 8.0;

@compute @workgroup_size(1, 2)
fn tell_ways(@builtin(global_invocation_id) id: vec3<u32>) {
  let corner = id.xy * vec2<u32>(8u, 4u);
  if (any(corner >= view.tiles)) {
    return;
  }
  let at = guide_of(corner);
  let fresh = (view.flags & KNOWN) == 0u;
  // How bright, by the square: what is bright in part is worth more than its mean.
  var told: array<vec2<f32>, 64>;
  for (var k = 0u; k < 16u; k++) {
    let four = select(glow_four(at + 4u * k), vec4<u32>(0u), fresh);
    told[4u * k] = unpack2x16float(four.x);
    told[4u * k + 1u] = unpack2x16float(four.y);
    told[4u * k + 2u] = unpack2x16float(four.z);
    told[4u * k + 3u] = unpack2x16float(four.w);
  }
  for (var k = 0u; k < 16u; k++) {
    let t = turn_of(vec2<u32>(corner.x / 2u + (k & 3u), corner.y + (k >> 2u)), view.count);
    if (any(t >= view.tiles)) {
      continue;
    }
    let tile = tile_at(vec2<i32>(t));
    let came = glow_four(soft_of(tile, 0u) + 4u);
    let many = bitcast<f32>(came.w);
    let kept = kept_of(tile);
    let worth = unpack2x16float(glow_word(kept + 13u)).y;
    if (many <= 0.0 || worth <= 0.0) {
      continue;
    }
    let light = brightness(vec3<f32>(unpack2x16float(came.x), unpack2x16float(came.y).x)) / worth;
    let field = field_of(opened_out(glow_word(kept + 3u)));
    let own = told[field];
    let sum = min(own.y + many, LATELY);
    told[field] = vec2<f32>(sqrt(mix(own.x * own.x, light * light, min(many / sum, 1.0))), sum);
  }
  var bright = 0.0;
  var many = 0.0;
  for (var k = 0u; k < 64u; k++) {
    bright += told[k].x * min(told[k].y, 1.0);
    many += min(told[k].y, 1.0);
  }
  let mean = bright / max(many, 1.0);
  for (var k = 0u; k < 16u; k++) {
    put_four(at + 4u * k, vec4<u32>(pack2x16float(told[4u * k]), pack2x16float(told[4u * k + 1u]), pack2x16float(told[4u * k + 2u]), pack2x16float(told[4u * k + 3u])));
  }
  for (var k = 0u; k < 8u; k++) {
    var four: vec4<u32>;
    for (var i = 0u; i < 4u; i++) {
      let a = told[8u * k + 2u * i];
      let b = told[8u * k + 2u * i + 1u];
      // Of what nobody has seen yet it is taken that it is as all others are.
      four[i] = pack2x16float(vec2<f32>((a.x * a.y + mean) / (a.y + 1.0), (b.x * b.y + mean) / (b.y + 1.0)));
    }
    put_four(at + WORTH + 4u * k, four);
  }
}
