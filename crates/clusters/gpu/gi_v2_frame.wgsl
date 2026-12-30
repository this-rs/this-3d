// Static WHOLE opt-in GI storage and token routing. Source #462 legacy glow prefix unchanged.
// One persistent ledger/slot/identity per tile; no world-cell cache in this reference.
// Header + 4 MiB ledgers + 8 MiB slots + 1 MiB identities = 13 MiB + 64 bytes.
const V2_HEADER=7211012u;
const V2_LEDGER=7211028u;
const V2_SLOT=8259604u;
const V2_ID=10356756u;
const V2_END=10618900u;
const V2_PRIMARY_WAIT=4u;
const V2_PRIMARY_TRACE=5u;
const V2_PRIMARY_HIT=6u;
const V2_SECONDARY_HIT=7u;
const V2_FAULT=8u;
fn v2_header()->PathHeader{return PathHeader(glow_four(V2_HEADER),glow_four(V2_HEADER+4u),glow_four(V2_HEADER+8u),glow_four(V2_HEADER+12u));}
fn v2_valid()->bool{
 if(arrayLength(&glow)<V2_END/4u){return false;}
 let h=v2_header();
 return path_header(h,h.epoch.x,h.hash_a,h.hash_b)==PATH_OK && h.format.w==TILES &&
   view.tiles.x!=0u && view.tiles.y!=0u && view.tiles.x<=TILES/view.tiles.y;
}
fn v2_ledger(tile:u32)->GiLedger{
 let at=V2_LEDGER+16u*tile;
 return GiLedger(glow_four(at),glow_four(at+4u),glow_four(at+8u),glow_four(at+12u));
}
fn v2_put_ledger(tile:u32,r:GiLedger){
 let at=V2_LEDGER+16u*tile;
 put_four(at,r.d_light_n);put_four(at+4u,r.d_lean_epoch);put_four(at+8u,r.i_light_m);put_four(at+12u,r.i_lean_version);
}
fn v2_slot(tile:u32)->PathSlot{
 let at=V2_SLOT+32u*tile;
 return PathSlot(glow_four(at),glow_four(at+4u),glow_four(at+8u),glow_four(at+12u),glow_four(at+16u),glow_four(at+20u),glow_four(at+24u),glow_four(at+28u));
}
fn v2_put_slot(tile:u32,s:PathSlot){
 let at=V2_SLOT+32u*tile;
 put_four(at,s.token);put_four(at+4u,s.origin_id);put_four(at+8u,s.origin_place);put_four(at+12u,s.origin_normal);
 put_four(at+16u,s.ray_start);put_four(at+20u,s.ray_state);put_four(at+24u,s.throughput);put_four(at+28u,s.indirect);
}
fn v2_identity(tile:u32)->vec4<u32>{return glow_four(V2_ID+4u*tile);}
fn v2_put_identity(tile:u32,identity:vec4<u32>){put_four(V2_ID+4u*tile,identity);}
fn v2_token(s:PathSlot)->PathToken{return PathToken(s.token.x,s.token.y,s.token.z);}
fn v2_fault(tile:u32,s:PathSlot,code:u32){
 var out=s;out.token.w=V2_FAULT;out.indirect.w=code;v2_put_slot(tile,out);
}
fn v2_same_identity(tile:u32,o:vec3<u32>)->bool{return all(v2_identity(tile).xyz==o);}
fn v2_admit(tile:u32,origin_id:vec4<u32>,place:vec3<f32>,direction:u32,face:u32,seed:u32){
 if(!v2_valid()||(view.flags&GI_V2_DRAIN)!=0u){return;}
 let h=v2_header();
 let s=v2_slot(tile);
 if(s.token.w!=PATH_IDLE){return;} // one outstanding primary per slot
 var l=v2_ledger(tile);
 if(all(l.d_light_n==vec4<u32>(0u)) && all(l.d_lean_epoch==vec4<u32>(0u)) &&
    all(l.i_light_m==vec4<u32>(0u)) && all(l.i_lean_version==vec4<u32>(0u))){
   l=gi_make(h.epoch.x);v2_put_ledger(tile,l);
 }
 if(gi_check(l,h.epoch.x)!=GI_OK || l.d_light_n.w!=l.i_light_m.w){
   v2_fault(tile,s,PATH_FORMAT);return;
 }
 if(l.d_light_n.w==GI_LIMIT){return;} // explicit capacity; existing estimate retained
 if(l.d_light_n.w==0u){v2_put_identity(tile,vec4<u32>(origin_id.xyz,0u));}
 else if(!v2_same_identity(tile,origin_id.xyz)){
   // Static fixed-pixel reference: a changed canonical source is not equivalent.
   // Preserve the past complete ledger, mark refusal instead of resetting it.
   v2_fault(tile,s,PATH_SCENE);return;
 }
 var n=path_empty();
 n.token=vec4<u32>(h.epoch.x,l.d_light_n.w,tile,V2_PRIMARY_WAIT);
 n.origin_id=origin_id;n.origin_place=vec4<u32>(bitcast<vec3<u32>>(place),direction);
 n.origin_normal=vec4<u32>(face,bitcast<u32>(1.0),0u,seed);
 v2_put_slot(tile,n);
}
