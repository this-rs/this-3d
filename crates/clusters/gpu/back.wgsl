// What comes back along the ways that met something: what falls there from the sun and the lamps, and from all else as far as that is known.

// How many stretches a walker goes on before it sets out anew, if it does not come to where nobody is.
const LONGEST_WALK = 8u;

// What a walker came to is told to the last places that it went on from. Each has it by as much as all between them send on; and as
// soon as it is far enough behind, or the walk is over, what is known of the last place makes up for the rest, and it is learnt.
fn tell_walk(id: u32, bare: vec3<f32>, color: vec3<f32>, around: vec4<f32>, worth: f32, place: vec3<f32>, face: vec3<f32>, far: f32, there: bool) {
  let walk = walk_of(id);
  let own = glow_word(walk + 4u);
  let come = own & (MENDS - 1u);
  let first = stop_of(id, come);
  // How it came there is told already.
  let came = glow_word(first + 10u);
  put_four(first, glow_four(walk));
  put_with(first + 4u, vec3<f32>(0.0), bitcast<u32>(far));
  put_four(first + 8u, vec4<u32>(color_told(vec3<f32>(1.0)), came, 0u));
  let over = !there || come + 1u >= LONGEST_WALK;
  for (var k = 0u; k < STOPS; k++) {
    if (k <= come) {
      let stop = stop_of(id, come - k);
      let last = glow_four(stop + 8u);
      let sent_on = color_of(last.xy) * worth;
      let told = glow_four(stop + 4u);
      let sum = bitcast<vec3<f32>>(told.xyz) + sent_on * bare;
      let rest = sent_on * color;
      if (over || k + 1u == STOPS) {
        learn(glow_triple(stop), opened_out(glow_word(stop + 3u)), sum + rest * around.rgb, bitcast<f32>(told.w), bitcast<f32>(last.z) * select(UNKNOWN_COUNTS, 1.0, !there || around.a > 0.0));
      } else {
        put_with(stop + 4u, sum, told.w);
        put_four(stop + 8u, vec4<u32>(color_told(rest), last.z, 0u));
      }
    }
  }
  put_with(walk, place, select(folded(face) | 1u, 0u, over));
  put_word(walk + 4u, (own & ~255u) | (come + 1u));
  put_word(walk + 5u, 0u);
  put_word(stop_of(id, come + 1u) + 10u, bitcast<u32>(worth));
}

@compute @workgroup_size(64)
fn back(@builtin(global_invocation_id) index: vec3<u32>) {
  let told = glow_four(MET_AT + MET * index.x);
  let id = told.x & 0xffffu;
  let ways = ways_of_frame();
  // Read once by all before some go on alone, for the reason that `follow.wgsl` gives.
  let begun = atomicLoad(&cells[0]) + near_word(0u) + book.anew + lamp_word(0u);
  if ((told.x >> 16u) != (view.count & 0xffffu) || id >= ways.all || (begun == 0x7fffffffu && view.count == 0u)) {
    return;
  }
  let walks = id < ways.walkers;
  let again = !walks && id < ways.before_tiles;
  // Where it began, and which way it went.
  let walk = walk_of(id);
  var t = vec2<u32>(0u);
  var kept = KEPT_AT;
  var start = vec3<f32>(0.0);
  var way = vec3<f32>(0.0);
  if (walks) {
    start = glow_triple(walk);
    start += opened_out(glow_word(walk + 3u)) * foot_at(start);
    way = opened_out(glow_word(walk + 6u));
  } else {
    if (again) {
      t = tile_again(ways, id);
    } else {
      t = tile_first(ways, id);
    }
    kept = kept_of(tile_at(vec2<i32>(t)));
    start = glow_triple(kept);
    way = opened_out(glow_word(kept + 3u));
  }
  let far = bitcast<f32>(told.y);
  let which = told.z;
  let there = which < MET_INSIDE;
  let lump = select(0u, which >> 8u, there);
  let place = start + way * far;
  let face = across_at(Meeting(far, lump, which & 127u, true, 0u), way);
  seed = mixed(select(id, glow_word(walk + 4u), walks) + mixed(view.count + 3u));
  // What falls there from the sun and the lamps and is sent on, as light that falls on whoever is at the other end; or what comes from
  // beyond all things.
  var bare = select(vec3<f32>(0.0), beyond(way) * (0.5 * TURN), which == MET_NOBODY);
  var color = vec3<f32>(0.0);
  var around = vec4<f32>(0.0);
  if (there) {
    let foot = foot_at(place);
    let rough = near_number(lump_at(lump) + LUMP_OFF);
    color = color_there(lump, which & 127u, place, max(foot, 0.05 * far));
    bare = color * (view.sunlight.rgb * sun_on(place, face, foot, rough) + lamps_on(place, face, foot, rough)) + near_triple(lump_at(lump) + 12u) * (0.5 * TURN);
    if (!again) {
      around = known_at(place, face);
    }
  }
  if (again) {
    tell_change(t, brightness(bare), glow_number(kept + 5u));
    return;
  }
  let falls = bare + color * around.rgb;
  // As long as nobody knows what lights that place in its turn, this counts for little.
  let counts = select(UNKNOWN_COUNTS, 1.0, !there || around.a > 0.0);
  tell_guide(start, way, brightness(falls), select(1u, 8u, !there || around.a > 0.0));
  if (walks) {
    let worth = glow_number(walk + 7u);
    let mends = glow_word(walk + 4u);
    let tile = mends >> 8u;
    if ((mends & MENDS) != 0u && there) {
      // Whoever met the place that it set out from did not know what lights it: now it is told, as if its tile had its turn again.
      let from_ = kept_of(tile - 1u);
      let two = glow_four(from_ + 12u);
      bring(tile - 1u, opened_out(glow_word(from_ + 3u)), (color_of(two.xy) + color_of(two.zw) * falls * worth) * worth_of(from_), counts, distance(glow_triple(from_), glow_triple(from_ + 8u)));
    }
    tell_walk(id, bare, color, around, worth, place, face, far, there);
    return;
  }
  let worth = worth_of(kept);
  bring(tile_at(vec2<i32>(t)), way, falls * worth, counts, far);
  put_four(kept + 4u, vec4<u32>(glow_word(kept + 4u), bitcast<u32>(brightness(bare)), select(select(NEW_THERE, KNOWN_THERE, around.a > 0.0), NOBODY_THERE, !there), 0u));
  put_with(kept + 8u, place, select(0u, folded(face), there));
  put_four(kept + 12u, vec4<u32>(color_told(falls) + vec2<u32>(0u, pack2x16float(vec2<f32>(0.0, worth))), color_told(color)));
}
const UNKNOWN_COUNTS = 0.125;

// Actual static V2 transport: same material, shadow, direct lamp and sky
// evaluation as back(), but the sampled path stays pending until completion.
@compute @workgroup_size(8,8)
fn back_v2(@builtin(global_invocation_id) id:vec3<u32>){
 if(any(id.xy>=view.tiles)||!v2_valid()){return;}
 let tile=tile_at(vec2<i32>(id.xy));let h=v2_header();
 var s=v2_slot(tile);
 let primary=s.token.w==V2_PRIMARY_HIT;
 if(!primary&&s.token.w!=V2_SECONDARY_HIT){return;}
 let t=v2_token(s);
 if(path_check(s,h,h.hash_a,h.hash_b,t)!=PATH_OK||t.tile!=tile||s.ray_state.w>view.count){
  v2_fault(tile,s,PATH_TOKEN);return;
 }
 let far=bitcast<f32>(s.ray_state.x);let which=s.ray_state.z;
 if(!(far>=0.0&&far<=GI_MAX)){v2_fault(tile,s,PATH_VALUE);return;}
 let there=which<MET_INSIDE;let lump=select(0u,which>>8u,there);
 let start=bitcast<vec3<f32>>(s.ray_start.xyz);let way=opened_out(s.ray_start.w);
 let place=start+way*far;
 var face=vec3<f32>(0.0,0.0,1.0);
 if(there){face=across_at(Meeting(far,lump,which&127u,true,0u),way);}
 seed=mixed(s.origin_normal.w+mixed(view.count+3u));
 var bare=select(vec3<f32>(0.0),beyond(way)*(0.5*TURN),which==MET_NOBODY);
 var color=vec3<f32>(0.0);
 if(there){
  let foot=foot_at(place);
  let rough=near_number(lump_at(lump)+LUMP_OFF);
  color=color_there(lump,which&127u,place,max(foot,0.05*far));
  var sun=vec2<f32>(0.0,1.0);
  if(any(view.sunlight.rgb>vec3<f32>(0.0))){sun=sun_on_v2(place,face,foot,rough);}
  let lamp=lamps_on_v2(place,face,foot,rough);
  if(sun.y==0.0||lamp.w==0.0){return;} // path stays HIT_READY, shadow pages requested; frozen near keeps hit valid
  bare=color*(view.sunlight.rgb*sun.x+lamp.rgb)+near_triple(lump_at(lump)+12u)*(0.5*TURN);
 }
 if(!gi_valid(bare,true)||!path_rho(color)){v2_fault(tile,s,PATH_VALUE);return;}
 let l=v2_ledger(tile);
 if(primary){
  if(!v2_same_identity(tile,s.origin_id.xyz)){v2_fault(tile,s,PATH_TOKEN);return;}
  let worth=bitcast<f32>(s.origin_normal.y);let direct=bare*worth;
  let begun=gi_begin(l,t.epoch,t.seq,direct,opened_out(s.origin_place.w)*brightness(direct));
  if(begun.code!=GI_OK){v2_fault(tile,s,PATH_ORDER);return;}
  var identity=v2_identity(tile);
  let close=1.0/max(far+2.0*tile_wide(glow_number(spot_of(tile)+11u)),1e-3);
  let near_sum=bitcast<f32>(identity.w)+close;
  if(!(near_sum>=0.0&&near_sum<=GI_MAX)){v2_fault(tile,s,PATH_OVERFLOW);return;}
  identity.w=bitcast<u32>(near_sum);
  if(!there||all(color==vec3<f32>(0.0))){
   let done=gi_finish(begun.record,t.epoch,t.seq,vec3<f32>(0.0),vec3<f32>(0.0));
   if(done.code!=GI_OK){v2_fault(tile,s,PATH_ORDER);return;}
   v2_put_ledger(tile,done.record);v2_put_identity(tile,identity);v2_put_slot(tile,path_empty());return;
  }
  // One secondary is always admitted. Its subsequent survival roulette
  // is done only after an *actual* local hit, never from missing cache data.
  var next_seed=s.origin_normal.w;
  next_seed=path_mixed(next_seed);let u=path_chance(next_seed);
  next_seed=path_mixed(next_seed);let v=path_chance(next_seed);
  s.origin_normal.w=next_seed;s.origin_normal.z=0u;s.token.w=PATH_WAIT_RAY;
  s.ray_start=vec4<u32>(bitcast<vec3<u32>>(place),0u);
  s.ray_state=vec4<u32>(bitcast<u32>(u),bitcast<u32>(v),folded(face),0u);
  s.throughput=vec4<u32>(bitcast<vec3<u32>>(color*worth),0u);
  s.indirect=vec4<u32>(0u);
  v2_put_ledger(tile,begun.record);v2_put_identity(tile,identity);v2_put_slot(tile,s);return;
 }
 s.token.w=PATH_TRACE;
 let kind=select(select(PATH_INSIDE,PATH_SKY,which==MET_NOBODY),PATH_SURFACE,there);
 let continued=path_hit(s,h,h.hash_a,h.hash_b,t,s.origin_normal.z,bitcast<f32>(s.ray_state.y),PathHit(kind,place,folded(face),bare,color));
 if(continued.code!=PATH_OK){v2_fault(tile,s,continued.code);return;}
 if(continued.slot.token.w==PATH_COMPLETE){
  let committed=path_commit(continued.slot,l,h,h.hash_a,h.hash_b,t,tile);
  if(committed.code!=PATH_OK){v2_fault(tile,continued.slot,committed.code);return;}
  v2_put_ledger(tile,committed.ledger);v2_put_slot(tile,committed.slot);
 }else{v2_put_slot(tile,continued.slot);}
}
