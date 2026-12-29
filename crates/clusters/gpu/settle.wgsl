// What came along the ways of this frame, with what is known from those before it, and then with what the tiles around know.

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
fn put_word(at: u32, x: u32) {
  glow[at >> 2u][at & 3u] = x;
}
fn tell(at: u32, it: Glow) {
  put_four(at, vec4<u32>(bitcast<vec3<u32>>(it.place), folded(it.normal)));
  put_four(at + 4u, vec4<u32>(pack2x16float(it.light.xy), pack2x16float(vec2<f32>(it.light.z, it.lean.x)), pack2x16float(it.lean.yz), pack2x16float(vec2<f32>(it.many, it.near))));
}

// From how many ways something is known at the most, where all is at rest, and where something changed of late: what comes from there
// by other ways takes some frames more.
// Over how much of the way to what sends its light a place has much the same.
const REACH = 1.5;
const LONGEST = 512.0;
const SHORTER = 24.0;
// How far off the plane of a place another one may lie and still have the same light, for each metre between them on the screen.
fn alike(place: vec3<f32>, normal: vec3<f32>, other: Glow, wide: f32) -> f32 {
  let off = abs(dot(other.place - place, normal)) / wide;
  let agree = clamp(dot(normal, other.normal), 0.0, 1.0);
  let a2 = agree * agree;
  let a4 = a2 * a2;
  let a8 = a4 * a4;
  return max(1.0 - off, 0.0) * a8 * a8;
}

@compute @workgroup_size(8, 8)
fn go_on_from(@builtin(global_invocation_id) id: vec3<u32>) {
  if (any(id.xy >= view.tiles)) {
    return;
  }
  let tile = tile_at(vec2<i32>(id.xy));
  let spot = spot_of(tile);
  let to = past_of(tile, 0u);
  let far = glow_number(spot + 11u);
  if (far == 0.0) {
    put_word(to + 7u, pack2x16float(vec2<f32>(-1.0, 0.0)));
    return;
  }
  let came = glow_at(soft_of(tile, 0u));
  let place = glow_triple(spot);
  let normal = opened_out(glow_word(spot + 3u));
  let nothing = Glow(place, normal, vec3<f32>(0.0), vec3<f32>(0.0), 0.0, 0.0);
  var sum = nothing;
  // What is known of the other surface that it has shown.
  var other = nothing;
  let moved = unpack2x16float(glow_word(spot + 8u));
  let was = vec2<f32>(pixel_of(id.xy)) + 0.5 - moved;
  if ((view.flags & KNOWN) != 0u && all(was > vec2<f32>(0.0)) && all(was < vec2<f32>(view.size))) {
    let before = glow_triple(spot + 4u);
    // As far as the pixel that was looked at has gone, so has its tile: where nobody moves a tile goes on from itself alone, and
    // nothing of what it knows is blurred from frame to frame.
    let at = vec2<f32>(id.xy) - moved / f32(view.tile);
    let first = floor(at + 0.004);
    let part = max(at - first, vec2<f32>(0.0));
    let wide = 0.5 * tile_wide(far);
    var all_ = 0.0;
    for (var k = 0u; k < 4u; k++) {
      let c = vec2<i32>(first) + vec2<i32>(i32(k & 1u), i32(k >> 1u));
      if (any(c < vec2<i32>(0)) || any(c >= vec2<i32>(view.tiles))) {
        continue;
      }
      let old = glow_at(past_of(tile_at(c), 1u));
      if (old.many <= 0.0) {
        continue;
      }
      let near_ = select(1.0 - part, part, vec2<bool>((k & 1u) != 0u, (k >> 1u) != 0u));
      let share = near_.x * near_.y * alike(before, normal, old, wide);
      sum.light += old.light * share;
      sum.lean += old.lean * share;
      sum.many += old.many * share;
      sum.near += old.near * share;
      all_ += share;
    }
    let most = mix(LONGEST, SHORTER, smoothstep(0.0, 0.05, glow_number(UNREST_AT)));
    let last = tile_at(clamp(vec2<i32>(floor(at + 0.5)), vec2<i32>(0), vec2<i32>(view.tiles) - 1));
    other = glow_at(aside_of(last, 1u));
    if (all_ > 0.02) {
      sum.light /= all_;
      sum.lean /= all_;
      sum.near /= all_;
      sum.many = sum.many / all_ * min(4.0 * all_, 1.0);
    } else {
      // It shows another surface than a frame ago: that one is put aside, and this one is gone on with, if it was.
      // One that was seen on the same plane, but elsewhere, has another light.
      sum = nothing;
      let on = view.before * vec4<f32>(other.place, 1.0);
      let apart = (on.xy / max(on.w, 1e-6) * vec2<f32>(0.5, -0.5) + 0.5) * vec2<f32>(view.size) - was;
      if (other.many > 0.0 && alike(before, normal, other, wide) > 0.5 && all(abs(apart) < vec2<f32>(1.5 * f32(view.tile) + 1.0))) {
        sum = Glow(place, normal, other.light, other.lean, other.many, other.near);
      }
      other = glow_at(past_of(last, 1u));
    }
    sum.many = min(sum.many, most);
    other.many = min(other.many, most);
  }
  // Where some of it has changed, the rest is of less use: the mean of the blocks around.
  let on = vec2<f32>(id.xy) / 8.0 - 0.4375;
  let corner = vec2<i32>(floor(on));
  let in_ = on - floor(on);
  let blocks = vec2<i32>((view.tiles + 7u) / 8u);
  var changed = 0.0;
  for (var k = 0u; k < 4u; k++) {
    let c = clamp(corner + vec2<i32>(i32(k & 1u), i32(k >> 1u)), vec2<i32>(0), blocks - 1);
    let near_ = select(1.0 - in_, in_, vec2<bool>((k & 1u) != 0u, (k >> 1u) != 0u));
    changed += near_.x * near_.y * glow_number(STIR_AT + u32(c.y * blocks.x + c.x));
  }
  // No more of them than have changed by a tenth in all.
  sum.many = min(sum.many, 0.2 / max(changed, 1e-6));
  other.many = min(other.many, 0.2 / max(changed, 1e-6));
  if (came.many > 0.0) {
    // What comes later counts for more: it knows more of what goes on from there.
    let counts = came.many * (1.0 + 64.0 / (32.0 + sum.many));
    let share = counts / (sum.many + counts);
    sum.light = mix(sum.light, came.light, share);
    sum.lean = mix(sum.lean, came.lean, share);
    sum.near = mix(sum.near, came.near, share);
    sum.many += came.many;
  }
  tell(to, sum);
  tell(aside_of(tile, 0u), other);
}

// What the tile beside another one knows, and by how much that is as good there, but for how much is known of it.
struct Beside {
  it: Glow,
  share: f32,
}
fn known_of(tile: u32, which: u32) -> Glow {
  return glow_at(select(soft_of(tile, which), past_of(tile, 0u), which == 2u));
}
fn beside_of(c: vec2<i32>, which: u32, own: Glow, wide: f32, reach: f32) -> Beside {
  let there = all(c >= vec2<i32>(0)) && all(c < vec2<i32>(view.tiles));
  let other = known_of(tile_at(select(vec2<i32>(0), c, there)), which);
  let to = (other.place - own.place) / reach;
  let share = alike(own.place, own.normal, other, wide) * max(1.0 - dot(to, to), 0.0);
  return Beside(other, select(0.0, share, there && other.many > 0.0));
}
// Tiles that lie on the same surface and look the same way have next to the same light: three times over nine of them, each time twice
// as far apart. Two that lie across from one another count as much as the one that counts for less: where a surface ends, what is
// known of it on the one side alone does not draw a tile there.
fn smoother(t: vec2<i32>, step: i32, which: u32) -> Glow {
  let own = known_of(tile_at(t), which);
  if (own.many < 0.0) {
    return own;
  }
  let wide = 0.5 * tile_wide(distance(own.place, view.eye)) * f32(step);
  // What is known from many ways has less need of those that are further off.
  let beside = select(1.0, clamp((48.0 - own.many) / 32.0, 0.0, 1.0), step == 4);
  // Light changes over as much of a surface as what sends it is far away: near a corner over little.
  let reach = REACH * clamp(sqrt(16.0 / max(own.many, 1.0)), 1.0, 4.0) / max(own.near, 1e-3);
  // One that little is known of takes it from wherever it is known.
  let sure = clamp(own.many / 64.0, 0.0, 1.0);
  var light = own.light * own.many;
  var lean = own.lean * own.many;
  var close = own.near * own.many;
  var all_ = own.many;
  for (var k = 0; k < 4; k++) {
    let off = vec2<i32>(k % 3, k / 3) - 1;
    let a = beside_of(t + off * step, which, own, wide, reach);
    let b = beside_of(t - off * step, which, own, wide, reach);
    // What is known from many ways counts for more.
    let share = mix(vec2<f32>(a.share, b.share), vec2<f32>(min(a.share, b.share)), sure) * vec2<f32>(a.it.many, b.it.many)
      * beside / f32((1 + abs(off.x)) * (1 + abs(off.y)));
    light += a.it.light * share.x + b.it.light * share.y;
    lean += a.it.lean * share.x + b.it.lean * share.y;
    close += a.it.near * share.x + b.it.near * share.y;
    all_ += share.x + share.y;
  }
  // One that nothing came to yet has it from those around.
  let one = 1.0 / max(all_, 1e-20);
  return Glow(own.place, own.normal, light * one, lean * one, max(own.many, min(all_, 0.5)), select(own.near, close * one, all_ > 0.0));
}
@compute @workgroup_size(8, 8)
fn smooth_one(@builtin(global_invocation_id) id: vec3<u32>) {
  if (all(id.xy < view.tiles)) {
    tell(soft_of(tile_at(vec2<i32>(id.xy)), 0u), smoother(vec2<i32>(id.xy), 1, 2u));
  }
}
@compute @workgroup_size(8, 8)
fn smooth_two(@builtin(global_invocation_id) id: vec3<u32>) {
  if (all(id.xy < view.tiles)) {
    tell(soft_of(tile_at(vec2<i32>(id.xy)), 1u), smoother(vec2<i32>(id.xy), 2, 0u));
  }
}
// And that is what the pixels see.
@group(1) @binding(1) var known: texture_storage_2d<rgba32uint, write>;
@compute @workgroup_size(8, 8)
fn smooth_four(@builtin(global_invocation_id) id: vec3<u32>) {
  if (all(id.xy < view.tiles)) {
    textureStore(known, id.xy, told_in_four(smoother(vec2<i32>(id.xy), 4, 1u)));
  }
}

// Publish only a completed static V2 ledger. A pending sample never becomes
// zero indirect light; retain the previous compatible completed tile.
@compute @workgroup_size(8,8)
fn settle_v2(@builtin(global_invocation_id) id:vec3<u32>){
 if(any(id.xy>=view.tiles)||!v2_valid()){return;}
 let tile=tile_at(vec2<i32>(id.xy));let spot=spot_of(tile);let to=past_of(tile,0u);
 let far=glow_number(spot+11u);
 let place=glow_triple(spot);let normal=opened_out(glow_word(spot+3u));
 let empty=Glow(place,normal,vec3<f32>(0.0),vec3<f32>(0.0),0.0,0.0);
 if(far==0.0){tell(to,Glow(place,normal,vec3<f32>(0.0),vec3<f32>(0.0),-1.0,0.0));return;}
 let id_now=glow_four(spot+4u).xyz;
 if(!v2_same_identity(tile,id_now)){tell(to,empty);return;}
 let l=v2_ledger(tile);let h=v2_header();
 if(gi_check(l,h.epoch.x)!=GI_OK){tell(to,empty);return;}
 let e=gi_estimate(l);
 if(e.complete){
  let near_sum=bitcast<f32>(v2_identity(tile).w);
  let near=near_sum/f32(e.n);
  if(!(near>=0.0&&near<=GI_MAX)){tell(to,empty);return;}
  let light=e.direct+e.indirect;let lean=e.d_lean+e.i_lean;
  if(!gi_valid(light,true)||!gi_valid(lean,false)||any(light>vec3<f32>(60000.0))||any(abs(lean)>vec3<f32>(60000.0))){
    v2_fault(tile,v2_slot(tile),PATH_OVERFLOW);tell(to,empty);return;
  }
  tell(to,Glow(place,normal,light,lean,f32(min(e.n,512u)),near));
 }else{
  let before=glow_at(past_of(tile,1u));
  // Header epoch + fixed sample point + canonical id gate are invariant.
  // This is the last fully committed estimate, never the incomplete mean.
  if(before.many>0.0){tell(to,Glow(place,normal,before.light,before.lean,before.many,before.near));}
  else{tell(to,empty);}
 }
}
