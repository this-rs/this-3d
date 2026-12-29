// The ways that light is followed along in a frame, to what each meets first. Whoever is done with one takes the next that nobody has: some
// ways are ten times as long as others, and many go side by side.

struct Met {
  // For whoever tells what comes back along those that met something: how many there are, by 64 at a time.
  x: atomic<u32>,
  y: u32,
  z: u32,
  many: atomic<u32>,
  first: u32,
  room: u32,
  late: u32,
  next: atomic<u32>,
}
@group(1) @binding(6) var<storage, read_write> met: Met;

// How much a way may spend in a frame. A few take much longer than all others, and those would have to wait: such a one goes on in the next
// frame, or when its tile has its turn again.
const PATIENCE = 40u;

fn leaves(place: vec3<f32>, face: vec3<f32>, way: vec3<f32>, t: f32) {
  // As the clusters that it meets are told more coarsely, it begins as far over the surface as they may be off.
  let foot = foot_at(place);
  set_out(place + face * foot, way, 0.25 * foot, 1e9, t);
}
// One that goes on from a place that light came to.
fn begin_walk(id: u32) -> bool {
  let walk = walk_of(id);
  if (glow_word(walk + 3u) == 0u) {
    return false;
  }
  leaves(glow_triple(walk), opened_out(glow_word(walk + 3u)), opened_out(glow_word(walk + 6u)), glow_number(walk + 5u));
  return true;
}
fn begin_again(ways: Ways, id: u32) -> bool {
  let t = tile_again(ways, id);
  let kept = kept_of(select(0u, tile_at(vec2<i32>(t)), all(t < view.tiles)));
  if (any(t >= view.tiles) || (glow_word(kept + 6u) & (NOT_GONE | NOT_DONE)) != 0u) {
    return false;
  }
  set_out(glow_triple(kept), opened_out(glow_word(kept + 3u)), glow_number(kept + 4u), 1e9, 0.0);
  return true;
}
fn begin_first(ways: Ways, id: u32) -> bool {
  let t = tile_first(ways, id);
  if (any(t >= view.tiles)) {
    return false;
  }
  let tile = tile_at(vec2<i32>(t));
  let kept = kept_of(tile);
  let spot = spot_of(tile);
  let far = glow_number(spot + 11u);
  if (far == 0.0) {
    put_word(kept + 6u, NOT_GONE);
    return false;
  }
  let place = glow_triple(spot);
  if (glow_word(kept + 6u) == NOT_DONE && (view.flags & KNOWN) != 0u && distance(glow_triple(kept), place) < 4.0 * tile_wide(far)) {
    set_out(glow_triple(kept), opened_out(glow_word(kept + 3u)), glow_number(kept + 4u), 1e9, glow_number(kept + 7u));
    return true;
  }
  let goes = glow_word(spot + 9u);
  leaves(place, opened_out(glow_word(spot + 7u)), opened_out(goes), 0.0);
  put_with(kept, going.start, goes);
  put_word(kept + 4u, bitcast<u32>(going.least));
  put_four(kept + 12u, vec4<u32>(0u, pack2x16float(vec2<f32>(0.0, glow_number(spot + 10u))), 0u, 0u));
  return true;
}
fn begin(ways: Ways, id: u32) -> bool {
  if (id >= ways.before_tiles) {
    return begin_first(ways, id);
  }
  if ((view.flags & KNOWN) == 0u) {
    return false;
  }
  if (id < ways.walkers) {
    return begin_walk(id);
  }
  return begin_again(ways, id);
}
// What it met is told to whoever knows what comes back from there.
fn end(ways: Ways, id: u32) {
  if (going.done) {
    // From the inside of something nothing comes.
    let what = select(select(MET_INSIDE, MET_NOBODY, best.lump == NOBODY), (best.lump << 8u) | best.triangle, best.lump != NOBODY && best.front);
    let at = atomicAdd(&met.many, 1u);
    put_four(MET_AT + MET * at, vec4<u32>(((view.count & 0xffffu) << 16u) | id, bitcast<u32>(best.far), what, 0u));
    if (at % 64u == 0u) {
      atomicAdd(&met.x, 1u);
    }
  } else if (id < ways.walkers) {
    // By the time it is done its tile has had its turn again, and is no longer to be mended.
    put_word(walk_of(id) + 4u, glow_word(walk_of(id) + 4u) & ~MENDS);
    put_word(walk_of(id) + 5u, bitcast<u32>(going.t));
  } else if (id >= ways.before_tiles) {
    put_four(kept_of(tile_at(vec2<i32>(tile_first(ways, id)))) + 4u, vec4<u32>(bitcast<u32>(going.least), 0u, NOT_DONE, bitcast<u32>(going.t)));
  }
}

@compute @workgroup_size(64)
fn follow() {
  find_world();
  let ways = ways_of_frame();
  // Each is read once by all before some go on alone: there are drivers that would not find it later.
  let begun = glow_word(0u) + atomicLoad(&cells[0]);
  var own = select(NOWHERE, 0u, begun == 0x7fffffffu && view.count == 0u);
  for (var k = 0u; k < 65536u; k++) {
    for (var i = 0u; i < 4u && own == NOWHERE; i++) {
      let id = atomicAdd(&met.next, 1u);
      if (id >= ways.all) {
        break;
      }
      if (begin(ways, id)) {
        own = id;
      }
    }
    if (own == NOWHERE) {
      if (atomicLoad(&met.next) >= ways.all) {
        break;
      }
      continue;
    }
    go_on_together(PATIENCE);
    // What was met before the place that it has come to is the first; what lies further on may have something before it.
    let waits = may_step() && going.spent >= PATIENCE;
    going.done = going.done || (waits && going.t >= best.far);
    if (going.done || waits) {
      end(ways, own);
      own = NOWHERE;
    }
  }
}

// Independent static V2 ray continuation: one tile owns one pending slot. The
// legacy MET list, MENDS and walker expiry are not used by this entry point.
fn v2_begin_trace(tile:u32)->bool{
 if(!v2_valid()){return false;}
 let h=v2_header();
 var s=v2_slot(tile);
 let t=v2_token(s);
 if(s.token.w!=V2_PRIMARY_WAIT && s.token.w!=V2_PRIMARY_TRACE &&
    s.token.w!=PATH_WAIT_RAY && s.token.w!=PATH_TRACE){return false;}
 if(path_check(s,h,h.hash_a,h.hash_b,t)!=PATH_OK||t.tile!=tile){v2_fault(tile,s,PATH_TOKEN);return false;}
 if(s.token.w==V2_PRIMARY_WAIT){
  let place=bitcast<vec3<f32>>(s.origin_place.xyz);
  let face=opened_out(s.origin_normal.x);let way=opened_out(s.origin_place.w);
  leaves(place,face,way,0.0);
  s.ray_start=vec4<u32>(bitcast<vec3<u32>>(going.start),s.origin_place.w);
  s.ray_state=vec4<u32>(bitcast<u32>(going.least),bitcast<u32>(going.t),s.origin_normal.x,0u);
  s.token.w=V2_PRIMARY_TRACE;v2_put_slot(tile,s);return true;
 }
 if(s.token.w==PATH_WAIT_RAY){
  let place=bitcast<vec3<f32>>(s.ray_start.xyz);let face=opened_out(s.ray_state.z);
  let u=bitcast<vec2<f32>>(s.ray_state.xy);
  let way=way_out(face,u);let direction=folded(way);
  leaves(place,face,opened_out(direction),0.0);
  let launched=path_launch(s,h,h.hash_a,h.hash_b,t,s.origin_normal.z,
     PathRay(going.start,direction,going.least,going.t,s.ray_state.z));
  if(launched.code!=PATH_OK){v2_fault(tile,s,launched.code);return false;}
  v2_put_slot(tile,launched.slot);return true;
 }
 let start=bitcast<vec3<f32>>(s.ray_start.xyz);let way=opened_out(s.ray_start.w);
 let least=bitcast<f32>(s.ray_state.x);let t0=bitcast<f32>(s.ray_state.y);
 if(!path_ray_valid(PathRay(start,s.ray_start.w,least,t0,s.ray_state.z))){v2_fault(tile,s,PATH_VALUE);return false;}
 set_out(start,way,least,1e9,t0);return true;
}
fn v2_end_trace(tile:u32){
 var s=v2_slot(tile);
 if(s.token.w!=V2_PRIMARY_TRACE&&s.token.w!=PATH_TRACE){return;}
 if(going.done){
  let what=select(select(MET_INSIDE,MET_NOBODY,best.lump==NOBODY),(best.lump<<8u)|best.triangle,best.lump!=NOBODY&&best.front);
  s.ray_state.x=bitcast<u32>(best.far);
  s.ray_state.z=what;
  s.ray_state.w=view.count;
  s.token.w=select(V2_SECONDARY_HIT,V2_PRIMARY_HIT,s.token.w==V2_PRIMARY_TRACE);
 }else{
  let old=bitcast<f32>(s.ray_state.y);
  if(!(going.t>=old&&going.t<=GI_MAX)){v2_fault(tile,s,PATH_VALUE);return;}
  if(going.t>old){
   if(s.throughput.w==0xffffffffu){v2_fault(tile,s,PATH_OVERFLOW);return;}
   s.ray_state.y=bitcast<u32>(going.t);s.throughput.w+=1u;
  }
 }
 v2_put_slot(tile,s);
}
@compute @workgroup_size(64)
fn follow_v2(){
 find_world();
 let valid=v2_valid();
 let total=select(0u,view.tiles.x*view.tiles.y,valid);
 let begun=glow_word(0u)+atomicLoad(&cells[0]);
 var own=select(NOWHERE,0u,begun==0x7fffffffu&&view.count==0u);
 for(var k=0u;k<65536u;k++){
  for(var i=0u;i<4u&&own==NOWHERE;i++){
   let tile=atomicAdd(&met.next,1u);
   if(tile>=total){break;}
   if(v2_begin_trace(tile)){own=tile;}
  }
  if(own==NOWHERE){
   if(atomicLoad(&met.next)>=total){break;}
   continue;
  }
  go_on_together(PATIENCE);
  let waits=may_step()&&going.spent>=PATIENCE;
  going.done=going.done||(waits&&going.t>=best.far);
  if(going.done||waits){v2_end_trace(own);own=NOWHERE;}
 }
}
