// Isolated v2 GI path slot, same 32-word layout as Rust. No active dispatch.
const PATH_MAGIC=0x444c4947u;
const PATH_VERSION=2u;
const PATH_STRIDE=32u;
const PATH_CAP=65536u;
const PATH_IDLE=0u;
const PATH_TRACE=1u;
const PATH_WAIT_RAY=2u;
const PATH_COMPLETE=3u;
const PATH_OK=0u;
const PATH_FORMAT=1u;
const PATH_SCENE=2u;
const PATH_TOKEN=3u;
const PATH_STATE=4u;
const PATH_ORDER=5u;
const PATH_VALUE=6u;
const PATH_CAPACITY=7u;
const PATH_OVERFLOW=8u;
const PATH_SKY=0u;
const PATH_INSIDE=1u;
const PATH_SURFACE=2u;
struct PathHeader{format:vec4<u32>, epoch:vec4<u32>, hash_a:vec4<u32>,hash_b:vec4<u32>}
struct PathToken{epoch:u32,seq:u32,tile:u32}
struct PathSlot{
 token:vec4<u32>, origin_id:vec4<u32>,origin_place:vec4<u32>,origin_normal:vec4<u32>,
 ray_start:vec4<u32>,ray_state:vec4<u32>,throughput:vec4<u32>,indirect:vec4<u32>
}
struct PathOrigin{identity:vec4<u32>,place:vec3<f32>,direction:u32,normal:u32,worth:f32}
struct PathRay{start:vec3<f32>,direction:u32,least:f32,t:f32,face:u32}
struct PathHit{kind:u32,place:vec3<f32>,normal:u32,bare:vec3<f32>,rho:vec3<f32>}
struct PathResult{slot:PathSlot,code:u32}
struct PathCommit{slot:PathSlot,ledger:GiLedger,code:u32}
fn path_make_header(epoch:u32,cap:u32,a:vec4<u32>,b:vec4<u32>)->PathHeader{
 return PathHeader(vec4<u32>(PATH_MAGIC,PATH_VERSION,PATH_STRIDE,cap),vec4<u32>(epoch,0u,0u,0u),a,b);
}
fn path_header(h:PathHeader,epoch:u32,a:vec4<u32>,b:vec4<u32>)->u32{
 if (h.format.x!=PATH_MAGIC||h.format.y!=PATH_VERSION||h.format.z!=PATH_STRIDE||h.format.w==0u||h.format.w>PATH_CAP||any(h.epoch.yzw!=vec3<u32>(0u))) {return PATH_FORMAT;}
 if (h.epoch.x!=epoch||any(h.hash_a!=a)||any(h.hash_b!=b)){return PATH_SCENE;}
 return PATH_OK;
}
fn path_empty()->PathSlot{let z=vec4<u32>(0u);return PathSlot(z,z,z,z,z,z,z,z);}
fn path_check(s:PathSlot,h:PathHeader,a:vec4<u32>,b:vec4<u32>,t:PathToken)->u32{
 let c=path_header(h,t.epoch,a,b);
 if(c!=PATH_OK){return c;}
 if(t.tile>=h.format.w){return PATH_CAPACITY;}
 if(any(s.token.xyz!=vec3<u32>(t.epoch,t.seq,t.tile))){return PATH_TOKEN;}
 return PATH_OK;
}
fn path_rho(r:vec3<f32>)->bool{return gi_valid(r,true)&&all(r<=vec3<f32>(1.0));}
fn path_ray_valid(r:PathRay)->bool{
 return gi_valid(r.start,false)&&r.least>=0.0&&r.least<=GI_MAX&&r.t>=0.0&&r.t<=GI_MAX;
}
fn path_set_ray(s:PathSlot,r:PathRay)->PathSlot{
 var out=s;out.ray_start=vec4<u32>(bitcast<vec3<u32>>(r.start),r.direction);
 out.ray_state=vec4<u32>(bitcast<u32>(r.least),bitcast<u32>(r.t),r.face,0u);out.token.w=PATH_TRACE;
 return out;
}
fn path_begin(s:PathSlot,h:PathHeader,a:vec4<u32>,b:vec4<u32>,t:PathToken,o:PathOrigin,r:PathRay,rho:vec3<f32>,seed:u32)->PathResult{
 let c=path_header(h,t.epoch,a,b);
 if(c!=PATH_OK){return PathResult(s,c);}
 if(s.token.w!=PATH_IDLE){return PathResult(s,PATH_STATE);}
 if(t.tile>=h.format.w){return PathResult(s,PATH_CAPACITY);}
 if(!gi_valid(o.place,false)||!(o.worth>=0.0&&o.worth<=2.0)||!path_rho(rho)||!path_ray_valid(r)){return PathResult(s,PATH_VALUE);}
 var z=path_empty();z.token=vec4<u32>(t.epoch,t.seq,t.tile,PATH_TRACE);z.origin_id=o.identity;
 z.origin_place=vec4<u32>(bitcast<vec3<u32>>(o.place),o.direction);
 z.origin_normal=vec4<u32>(o.normal,bitcast<u32>(o.worth),0u,seed);
 z=path_set_ray(z,r);
 z.throughput=vec4<u32>(bitcast<vec3<u32>>(rho*o.worth),0u);
 return PathResult(z,PATH_OK);
}
fn path_wait(s:PathSlot,h:PathHeader,a:vec4<u32>,b:vec4<u32>,t:PathToken,step:u32,old_t:f32,new_t:f32)->PathResult{
 let c=path_check(s,h,a,b,t);if(c!=PATH_OK){return PathResult(s,c);}
 if(s.token.w!=PATH_TRACE){return PathResult(s,PATH_STATE);}
 if(s.origin_normal.z!=step||s.ray_state.y!=bitcast<u32>(old_t)){return PathResult(s,PATH_ORDER);}
 if(!(new_t>old_t&&new_t<=GI_MAX)){return PathResult(s,PATH_VALUE);}
 if(s.throughput.w==0xffffffffu){return PathResult(s,PATH_OVERFLOW);}
 var out=s;out.ray_state.y=bitcast<u32>(new_t);out.throughput.w+=1u;
 return PathResult(out,PATH_OK);
}
fn path_mixed(x:u32)->u32{
 let a=x*747796405u+2891336453u;let b=((a>>((a>>28u)+4u))^a)*277803737u;
 return (b>>22u)^b;
}
fn path_chance(x:u32)->f32{return f32(x>>8u)/16777216.0;}
fn path_hit(s:PathSlot,h:PathHeader,a:vec4<u32>,b:vec4<u32>,t:PathToken,step:u32,resume_t:f32,hit:PathHit)->PathResult{
 let c=path_check(s,h,a,b,t);if(c!=PATH_OK){return PathResult(s,c);}
 if(s.token.w!=PATH_TRACE){return PathResult(s,PATH_STATE);}
 if(s.origin_normal.z!=step||s.ray_state.y!=bitcast<u32>(resume_t)){return PathResult(s,PATH_ORDER);}
 if(hit.kind>PATH_SURFACE){return PathResult(s,PATH_VALUE);}
 if(hit.kind==PATH_SURFACE&&(!gi_valid(hit.place,false)||!path_rho(hit.rho))){return PathResult(s,PATH_VALUE);}
 let bare=select(hit.bare,vec3<f32>(0.0),hit.kind==PATH_INSIDE);
 if(!gi_valid(bare,true)){return PathResult(s,PATH_VALUE);}
 let tr=bitcast<vec3<f32>>(s.throughput.xyz);
 let sum=bitcast<vec3<f32>>(s.indirect.xyz)+tr*bare;
 if(!gi_valid(sum,true)){return PathResult(s,PATH_OVERFLOW);}
 var out=s;out.indirect=vec4<u32>(bitcast<vec3<u32>>(sum),0u);
 if(hit.kind==PATH_SURFACE){
  let q=max(hit.rho.x,max(hit.rho.y,hit.rho.z));
  var seed=s.origin_normal.w;
  if(q>0.0){
   seed=path_mixed(seed);
   if(path_chance(seed)<q){
    let next=tr*(hit.rho/q);
    if(!gi_valid(next,true)||step==0xffffffffu){return PathResult(s,PATH_OVERFLOW);}
    seed=path_mixed(seed);let u=path_chance(seed);seed=path_mixed(seed);let v=path_chance(seed);
    out.token.w=PATH_WAIT_RAY;out.origin_normal.z=step+1u;out.origin_normal.w=seed;
    out.ray_start=vec4<u32>(bitcast<vec3<u32>>(hit.place),0u);
    out.ray_state=vec4<u32>(bitcast<u32>(u),bitcast<u32>(v),hit.normal,0u);
    out.throughput=vec4<u32>(bitcast<vec3<u32>>(next),0u);
    return PathResult(out,PATH_OK);
   }
  }
  out.origin_normal.w=seed;
 }
 out.token.w=PATH_COMPLETE;return PathResult(out,PATH_OK);
}
fn path_launch(s:PathSlot,h:PathHeader,a:vec4<u32>,b:vec4<u32>,t:PathToken,step:u32,r:PathRay)->PathResult{
 let c=path_check(s,h,a,b,t);if(c!=PATH_OK){return PathResult(s,c);}
 if(s.token.w!=PATH_WAIT_RAY){return PathResult(s,PATH_STATE);}
 if(s.origin_normal.z!=step){return PathResult(s,PATH_ORDER);}
 if(!path_ray_valid(r)||r.t!=0.0){return PathResult(s,PATH_VALUE);}
 return PathResult(path_set_ray(s,r),PATH_OK);
}
fn path_opened(told:u32)->vec3<f32>{
 let p=unpack2x16snorm(told);let z=1.0-abs(p.x)-abs(p.y);let over=max(-z,0.0);
 return normalize(vec3<f32>(p+select(vec2<f32>(over),vec2<f32>(-over),p>=vec2<f32>(0.0)),z));
}
fn path_commit(s:PathSlot,l:GiLedger,h:PathHeader,a:vec4<u32>,b:vec4<u32>,t:PathToken,ledger_tile:u32)->PathCommit{
 let c=path_check(s,h,a,b,t);if(c!=PATH_OK){return PathCommit(s,l,c);}
 if(ledger_tile!=t.tile){return PathCommit(s,l,PATH_TOKEN);}
 if(s.token.w!=PATH_COMPLETE){return PathCommit(s,l,PATH_STATE);}
 if(gi_check(l,t.epoch)!=GI_OK){return PathCommit(s,l,PATH_TOKEN);}
 let light=bitcast<vec3<f32>>(s.indirect.xyz);
 let lean=path_opened(s.origin_place.w)*dot(light,vec3<f32>(0.2126,0.7152,0.0722));
 let done=gi_finish(l,t.epoch,t.seq,light,lean);
 if(done.code!=GI_OK){return PathCommit(s,l,PATH_ORDER);}
 return PathCommit(path_empty(),done.record,PATH_OK);
}
