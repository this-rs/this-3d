// A single shared exact primary geometry query per pixel, independent of
// wavelength. Each source geometry weight stays independent and is fused
// only with the admitted per-object spectral table. The specular function is
// the same as the prior qualified high/low refinement, not a second solver.
struct PrimaryRecord{
  direction:DV,
  t:DS,
  normal:DV,
  near:DS,
  far:DS,
  cosine:DS,
  owner:u32,
  status:u32,
  material_slot:u32, // exact geometry owner or explicit source face phase
  source_piece:u32, // exact native-equivalent packed triangle row; NONE if analytic
  layered_cache:u32, // explicit per-source sample angular cache present
}
@group(0) @binding(10) var<storage, read_write> primary_cache:array<PrimaryRecord>;
@group(0) @binding(12) var<storage, read_write> primary_source_weights:array<f32>;
@compute @workgroup_size(32)
fn spectral_prepare_primary(@builtin(global_invocation_id) id:vec3<u32>){
  let local_pixel=id.x;
  if local_pixel>=arrayLength(&primary_cache){return;}
  primary_cache[local_pixel]=PrimaryRecord();
  if !valid_scene(){return;}
  let pixel=local_pixel+u32(camera.right.w);
  if pixel>=camera.image.x*camera.image.y||(camera.up.w>0.0&&local_pixel>=u32(camera.up.w)){return;}
  let base=arrayLength(&scene_objects)*16u+arrayLength(&scene_bands)*8u;
  if arrayLength(&exact_low)!=base+20u{return;}
  let x=pixel%camera.image.x;let y=pixel/camera.image.x;
  let px=f32(x)+0.5-0.5*f32(camera.image.x);let py=0.5*f32(camera.image.y)-(f32(y)+0.5);
  let eye=DV(camera.eye.xyz,low3(base));let forward=DV(camera.forward.xyz,low3(base+4u));
  let right=DV(camera.right.xyz,low3(base+8u));let up=DV(camera.up.xyz,low3(base+12u));
  let tangent=DS(camera.clip.x,exact_low[base+16u]);
  let camera_scale=ds_div(ds(0.5*f32(camera.image.y)),tangent);
  let d=dv_norm(dv_add(dv_add(dv_scale(forward,camera_scale),dv_scale(right,ds(px))),dv_scale(up,ds(py))));
  if !dv_valid(eye)||!dv_valid(d){return;}
  let cosine=dv_dot(d,forward);
  let near=ds_div(DS(camera.clip.y,exact_low[base+17u]),cosine);
  let far=ds_div(DS(camera.clip.z,exact_low[base+18u]),cosine);
  let first=precise_nearest(eye,d,near,far);
  let many=arrayLength(&scene_objects);
  let at=local_pixel*many;
  if at+many>arrayLength(&primary_source_weights){return;}
  for(var k=0u;k<many;k++){primary_source_weights[at+k]=0.0;}
  var geometry=0.0;
  if first.owner!=NONE&&scene_objects[first.owner].half_law.w==5.0{
    let object=scene_objects[first.owner];
    let point=dv_add(eye,dv_scale(d,first.t));
    var normal=first.normal;
    if !ds_lt(dv_dot(d,normal),ds(0.0)){normal=dv_neg(normal);}
    if !dv_valid(point)||!dv_valid(normal){return;}
    // Per-source geometric visibility coefficient, wavelength independent.
    // No material colour or spectrum is baked into the cached geometry.
    for(var k=0u;k<many;k++){
      let weight=area_weight(scene_bands[0],dv_value(point),dv_value(normal),dv_value(d),first.owner,k,0.0,false);
      if !(weight>=0.0&&weight<=1e6){return;}
      primary_source_weights[at+k]=weight;
    }
  }
  primary_cache[local_pixel]=PrimaryRecord(d,first.t,first.normal,near,far,cosine,first.owner,1u,first.owner,NONE,0u);
}
fn cached_opaque_power_stride(record:PrimaryRecord, local_pixel:u32,band:u32,stride:u32)->f32{
  let object=scene_objects[record.owner];let law=object.half_law.w;
  var power=0.0;
  if law==1.0{power=material_band(record.owner,band).source.x;}
  if law==5.0{
    let many=arrayLength(&scene_objects);let at=local_pixel*stride;
    if at+many>arrayLength(&primary_source_weights){return -1.0;}
    for(var k=0u;k<many;k++){power+=primary_source_weights[at+k]*material_band(k,band).source.x;}
    power*=material_band(record.material_slot,band).optical.x/PI_AREA;
  }
  return power;
}
fn cached_opaque_power(record:PrimaryRecord,local_pixel:u32,band:u32)->f32{
  return cached_opaque_power_stride(record,local_pixel,band,arrayLength(&scene_objects));
}
@compute @workgroup_size(32)
fn spectral_trace_cached(@builtin(global_invocation_id) id:vec3<u32>){
  let index=id.x;
  if index>=arrayLength(&spectral_pixels){return;}
  spectral_pixels[index]=SceneResult();
  if !valid_scene()||!material_table_valid(){return;}
  let local_pixel=index/camera.image.w;let band=index%camera.image.w;
  if local_pixel>=arrayLength(&primary_cache){return;}
  let pixel=local_pixel+u32(camera.right.w);
  if pixel>=camera.image.x*camera.image.y||(camera.up.w>0.0&&local_pixel>=u32(camera.up.w)){return;}
  let record=primary_cache[local_pixel];if record.status!=1u{return;}
  let b=scene_bands[band];
  for(var k=0u;k<arrayLength(&scene_objects);k++){if !material_valid(k,band){return;}}
  // Table-only admission exports zero in the historical shared optical columns.
  // Old witnesses retain their original bounded columns, but transport
  // always reads the explicit owner table, never these placeholder values.
  let legacy_columns=all(b.optical.xy>=vec2<f32>(0.1))&&all(b.optical.xy<=vec2<f32>(10.0))&&b.optical.z>=1e-4&&b.optical.z<=20.0&&b.optical.w>=0.0&&b.optical.w<=1e6;
  if !(all(b.optical==vec4<f32>(0.0))||legacy_columns)||!all(b.cie.xyz>=vec3<f32>(0.0))||!all(b.cie.xyz<=vec3<f32>(2.0))||!(b.cie.w>=360.0&&b.cie.w<=830.0){return;}
  var out=SceneResult(vec4<f32>(0.0,select(ds_value(ds_mul(record.t,record.cosine)),0.0,record.owner==NONE),0.0,1.0),vec4<f32>(vec3<f32>(0.0),select(f32(record.owner+1u),0.0,record.owner==NONE)));
  if record.owner==NONE{spectral_pixels[index]=out;return;}
  let object=scene_objects[record.owner];let law=object.half_law.w;
  if law==0.0||law==1.0||law==5.0{
    let power=cached_opaque_power(record,local_pixel,band);
    if !(power>=0.0&&power<=1e6){return;}
    out.data.x=power;out.xyz=vec4<f32>(b.cie.xyz*power,out.xyz.w);spectral_pixels[index]=out;return;
  }
  let base=arrayLength(&scene_objects)*16u+arrayLength(&scene_bands)*8u;
  let eye=DV(camera.eye.xyz,low3(base));
  let first=DH(record.t,record.owner,record.normal);
  transport_precise(index,pixel%camera.image.x,pixel/camera.image.x,eye,record.direction,record.near,record.far,record.cosine,first,b,band);
}
