// Test-only one-bounce fixture, actual shared exact source ray and hit owner.
// No production GPU mode or RGB contribution. 16x16 native midpoint pairs.
struct BounceProbe{origin:vec4<f32>,direction:vec4<f32>,owners:vec4<u32>}
@group(0) @binding(15) var<storage,read> bounce_probes:array<BounceProbe>;
@group(0) @binding(16) var<storage,read_write> bounce_out:array<vec4<f32>>;
struct TransferSample{weight:f32,point:DV,normal:DV,valid:u32}
fn transfer_sample(receiver:DH,point:DV,source:u32,col:u32,row:u32)->TransferSample{
  var result=TransferSample();
  let o=scene_objects[source];if o.position_shape.w!=3.0||source==receiver.owner{return result;}
  let n=dv_norm(precise_rotate(source,dv(vec3<f32>(0,1,0)),false));
  let local=vec3<f32>((f32(col)+0.5)/8.0-1.0,0,(f32(row)+0.5)/8.0-1.0);
  let half=DV(o.half_law.xyz,low3(source*16u+4u));
  let location=DV(o.position_shape.xyz,low3(source*16u));
  let sample_point=dv_add(location,precise_rotate(source,dv_mul(dv(local),half),false));
  let physical=dv_sub(sample_point,point);let len2=dv_dot(physical,physical);
  if !ds_lt(ds(4e-16),len2){return result;}
  let direction=dv_norm(physical);let ci=ds_value(dv_dot(receiver.normal,direction));let co=-ds_value(dv_dot(n,direction));
  if !(ci>0.0&&co>0.0){return result;}
  let biased=precise_origin(point,receiver.normal,1.0);
  let hit=precise_nearest(biased,dv_norm(dv_sub(sample_point,biased)),ds(1e-8),ds(INF));
  if hit.owner!=source{return result;}
  let actual=precise_nearest(point,direction,ds(1e-8),ds(INF));
  if actual.owner!=source||!ds_lt(dv_dot(actual.normal,direction),ds(0.0)){return result;}
  result.weight=4.0*o.half_law.x*o.half_law.z/256.0*ci*co/ds_value(len2);
  result.point=dv_add(point,dv_scale(direction,actual.t));result.normal=actual.normal;result.valid=1u;
  return result;
}
fn true_direct(receiver:DH,point:DV,lamp:u32,band:u32)->f32{
  var v=0.0;
  for(var row=0u;row<16u;row++){for(var col=0u;col<16u;col++){
    let t=transfer_sample(receiver,point,lamp,col,row);if t.valid==1u{v+=t.weight;}
  }}
  return v*material_band(receiver.owner,band).optical.x/PI_AREA*material_band(lamp,band).source.x;
}
@compute @workgroup_size(32)
fn spectral_bounce_witness(@builtin(global_invocation_id) id:vec3<u32>){
  let k=id.x/257u;let lane=id.x%257u;if k>=arrayLength(&bounce_probes){return;}bounce_out[id.x]=vec4<f32>(0);
  let q=bounce_probes[k];let band=q.owners.w;let recv=q.owners.x;let a=q.owners.y;let lamp=q.owners.z;
  if recv==a||recv==lamp||a==lamp||scene_objects[recv].half_law.w!=5.0||scene_objects[a].half_law.w!=5.0||scene_objects[lamp].half_law.w!=1.0{return;}
  for(var j=0u;j<arrayLength(&scene_objects);j++){if !material_valid(j,band){return;}}
  let origin=dv(q.origin.xyz);let direction=dv(q.direction.xyz);let first=precise_nearest(origin,direction,ds(1e-8),ds(INF));
  if first.owner!=recv||!ds_lt(dv_dot(first.normal,direction),ds(0)){return;}
  let point=dv_add(origin,dv_scale(direction,first.t));
  if lane==256u{
    let direct=true_direct(first,point,lamp,band);
    if !(direct>=0.0&&direct<=0.7){return;}
    bounce_out[id.x]=vec4<f32>(direct,0,0,1.0);return;
  }
  let t=transfer_sample(first,point,a,lane%16u,lane/16u);
  if t.valid==0u{bounce_out[id.x]=vec4<f32>(0,0,0,1.0);return;}
  let receiver2=DH(ds(0),a,t.normal);
  let b=true_direct(receiver2,t.point,lamp,band)*t.weight*material_band(recv,band).optical.x/PI_AREA;
  if !(b>=0.0&&b<=0.7){return;}
  bounce_out[id.x]=vec4<f32>(0,b,1.0,1.0);
}
