// Explicit opaque constant-spectrum mesh admission. This adapter shares
// the exact native BVH and existing high/low metric geometry, per-source
// area integration, spectral material table and CIE accumulation.
// Mixed optical/specular mesh transport and texture spectra are refused.
struct GeometryHit{
  t:DS,owner:u32,status:u32,normal:DV,shading:DV,piece:u32
}
fn mesh_bound_start()->u32{return arrayLength(&scene_objects)*16u+arrayLength(&scene_bands)*8u+20u;}
fn mesh_metadata_base()->u32{return mesh_bound_start()+arrayLength(&scene_objects)*11u;}
fn mesh_metadata_valid()->bool{
  let base=mesh_metadata_base();let len=arrayLength(&exact_low);
  if len==base{return true;}
  if len<=base{return false;}
  let raw_phases=exact_low[base];
  if !exact_index(raw_phases)||raw_phases==0.0||raw_phases>128.0{return false;}
  let phases=u32(raw_phases);let owners=arrayLength(&scene_objects);
  let plain=base+1u+phases+arrayLength(&mesh_rows);
  if len!=plain&&!(len==plain+1u&&exact_low[plain]==1.0){return false;}
  for(var k=0u;k<phases;k++){
    let raw_owner=exact_low[base+1u+k];
    if !exact_index(raw_owner)||raw_owner>=f32(owners){return false;}
    let owner=u32(raw_owner);
    if scene_objects[owner].position_shape.w!=6.0||scene_objects[owner].half_law.w!=5.0{return false;}
  }
  return true;
}
fn mesh_layered_mode()->bool{
  let base=mesh_metadata_base();let len=arrayLength(&exact_low);
  if len==base{return false;}
  if !mesh_metadata_valid(){return false;}
  let plain=base+1u+u32(exact_low[base])+arrayLength(&mesh_rows);
  return len==plain+1u&&exact_low[plain]==1.0;
}
fn area_emitter_count()->u32{
  var n=0u;for(var k=0u;k<arrayLength(&scene_objects);k++){
    let obj=scene_objects[k];if obj.position_shape.w==3.0&&obj.half_law.w==1.0{n++;}
  }return n;
}
fn mesh_primary_stride(layered:bool)->u32{
  let many=arrayLength(&scene_objects);
  return many+select(0u,area_emitter_count()*u32(camera.eye.w)*4u,layered);
}
fn source_piece_material(h:GeometryHit)->u32{
  if h.owner==NONE{return NONE;}
  let base=mesh_metadata_base();
  if arrayLength(&exact_low)==base{return h.owner;}
  if !mesh_metadata_valid(){return NONE;}
  let phases=u32(exact_low[base]);let owners=arrayLength(&scene_objects);
  var declared=false;
  for(var k=0u;k<phases;k++){
    if u32(exact_low[base+1u+k])==h.owner{declared=true;}
  }
  if h.piece==NONE{if declared{return NONE;}return h.owner;}
  if h.piece>=arrayLength(&mesh_rows){return NONE;}
  let raw_slot=exact_low[base+1u+phases+h.piece];
  if !exact_index(raw_slot){return NONE;}
  let slot=u32(raw_slot);
  // A heterogeneous owner may never fall back to its base uniform
  // material; a uniform owner cannot borrow another object's phase.
  if !declared&&slot==h.owner{return slot;}
  if declared&&slot>=owners&&slot<owners+phases&&u32(exact_low[base+1u+slot-owners])==h.owner{return slot;}
  return NONE;
}
fn geometry_query(origin:DV,dir:DV,min_t:DS,max_t:DS)->GeometryHit{
  var out=GeometryHit(max_t,NONE,2u,dv(vec3<f32>(0.0)),dv(vec3<f32>(0.0)),NONE);
  let base=mesh_bound_start();
  if !mesh_metadata_valid(){out.status=0u;return out;}
  for(var k=0u;k<arrayLength(&scene_objects);k++){
    let obj=scene_objects[k];
    if obj.position_shape.w==6.0{
      let i=base+4u*k;
      let root=exact_low[i];let nodes=exact_low[i+1u];let triangles=exact_low[i+2u];let depth=exact_low[i+3u];
      if !exact_index(root)||!exact_index(nodes)||!exact_index(triangles)||!exact_index(depth){out.status=0u;return out;}
      let semiaxes=precise_half(k);
      let local_o=dv_div(precise_rotate(k,dv_sub(origin,precise_position(k)),true),semiaxes);
      let local_d=dv_div(precise_rotate(k,dir,true),semiaxes);
      let m=native_mesh_query(MeshBound(u32(root),u32(nodes),u32(triangles),u32(depth)),local_o,local_d,min_t,out.t,obj.material.w==0.0,NONE);
      if m.status==0u{out.status=0u;return out;}
      if m.status==1u{
        let normal=dv_norm(precise_rotate(k,dv_div(m.outward,semiaxes),false));
        var shading=dv_norm(precise_rotate(k,dv_div(m.shading,semiaxes),false));
        if ds_lt(dv_dot(shading,normal),ds(0.0)){shading=dv_neg(shading);}
        if !dv_valid(normal)||!dv_valid(shading){out.status=0u;return out;}
        out=GeometryHit(m.t,k,1u,normal,shading,m.owner_piece);
      }
    }else{
      let h=precise_hit(k,origin,dir,min_t,out.t);
      if h.owner!=NONE{out=GeometryHit(h.t,k,1u,h.normal,h.normal,NONE);}
    }
  }return out;
}
// A source point inside a disjoint admitted plane establishes the maximum
// relevant ray parameter. Any true blocker strictly before that plane is
// enough; unlike a nearest query, a found blocker may end traversal.
// For a clear ray, every potentially crossed native node is still visited
// and any incomplete work refuses. A receiver mesh is never skipped.
fn geometry_blocked_before(origin:DV,dir:DV,end:DV,min_t:DS,max_t:DS,source:u32)->u32{
  let base=mesh_bound_start();let many=arrayLength(&scene_objects);
  if !mesh_metadata_valid(){return 0u;}
  // Conservative source segment bounds, using both the intended point
  // and actual high/low native plane hit endpoint. They can only skip
  // objects proven disjoint from the segment, never accept a hit.
  let plane_end=dv_add(origin,dv_scale(dir,max_t));
  let seg_lo=dv_make(ds_min(dv_get(origin,0u),ds_min(dv_get(end,0u),dv_get(plane_end,0u))),ds_min(dv_get(origin,1u),ds_min(dv_get(end,1u),dv_get(plane_end,1u))),ds_min(dv_get(origin,2u),ds_min(dv_get(end,2u),dv_get(plane_end,2u))));
  let seg_hi=dv_make(ds_max(dv_get(origin,0u),ds_max(dv_get(end,0u),dv_get(plane_end,0u))),ds_max(dv_get(origin,1u),ds_max(dv_get(end,1u),dv_get(plane_end,1u))),ds_max(dv_get(origin,2u),ds_max(dv_get(end,2u),dv_get(plane_end,2u))));
  var inverse=dv(vec3<f32>(0.0));
  for(var axis=0u;axis<3u;axis++){
    let d=dv_get(dir,axis);if d.x!=0.0||d.y!=0.0{let r=ds_div(ds(1.0),d);inverse.h[axis]=r.x;inverse.l[axis]=r.y;}
  }
  for(var k=0u;k<many;k++){
    if k==source{continue;}
    let box_at=base+many*5u+k*6u;
    let box_lo=dv(low3(box_at));let box_hi=dv(low3(box_at+3u));
    if !dv_valid(box_lo)||!dv_valid(box_hi)||any(box_lo.h>box_hi.h){return 0u;}
    var disjoint=false;
    for(var axis=0u;axis<3u;axis++){
      if ds_lt(dv_get(seg_hi,axis),dv_get(box_lo,axis))||ds_lt(dv_get(box_hi,axis),dv_get(seg_lo,axis)){disjoint=true;break;}
    }
    if disjoint{continue;}
    let obj=scene_objects[k];
    if obj.position_shape.w==6.0{
      if !mesh_boxed(box_lo,box_hi,origin,dir,inverse,min_t,max_t){continue;}
      let i=base+4u*k;
      let root=exact_low[i];let nodes=exact_low[i+1u];let triangles=exact_low[i+2u];let depth=exact_low[i+3u];
      if !exact_index(root)||!exact_index(nodes)||!exact_index(triangles)||!exact_index(depth){return 0u;}
      let semiaxes=precise_half(k);
      let local_o=dv_div(precise_rotate(k,dv_sub(origin,precise_position(k)),true),semiaxes);
      let local_d=dv_div(precise_rotate(k,dir,true),semiaxes);
      let m=native_mesh_query_mode(MeshBound(u32(root),u32(nodes),u32(triangles),u32(depth)),local_o,local_d,min_t,max_t,obj.material.w==0.0,NONE,true);
      if m.status==0u{return 0u;}
      if m.status==1u{return 1u;}
    }else{
      let h=precise_hit(k,origin,dir,min_t,max_t);
      if h.owner!=NONE{return 1u;}
    }
  }return 2u;
}
// Exact physical area quadrature; no whole-receiver skip on nonconvex
// meshes. The true biased origin and every blocker (including another
// triangle of the same receiving specimen) participate in first-hit test.
fn mesh_area_weight(point:DV,normal:DV,view_dir:DV,receiver:u32,id:u32,cache_sample:bool,sample_at:u32)->f32{
  let count=u32(camera.eye.w);
  if count==0u||id==receiver{return 0.0;}
  let light=scene_objects[id];
  if light.position_shape.w!=3.0||light.half_law.w!=1.0{return 0.0;}
  let nx=select(8u,4u,count==16u);let ny=count/nx;
  let half_extent=precise_half(id);
  let outward=precise_rotate(id,dv(vec3<f32>(0.0,1.0,0.0)),false);
  let cell=ds_div(ds_mul(ds(4.0),ds_mul(dv_get(half_extent,0u),dv_get(half_extent,2u))),ds(f32(count)));
  let origin=precise_origin(point,normal,1.0);
  var incident=ds(0.0);
  for(var row=0u;row<ny;row++){
    let v=ds_sub(ds_div(ds(2.0*(f32(row)+0.5)),ds(f32(ny))),ds(1.0));
    for(var col=0u;col<nx;col++){
      let u=ds_sub(ds_div(ds(2.0*(f32(col)+0.5)),ds(f32(nx))),ds(1.0));
      let local=dv_make(ds_mul(u,dv_get(half_extent,0u)),ds(0.0),ds_mul(v,dv_get(half_extent,2u)));
      let source_point=dv_add(precise_position(id),precise_rotate(id,local,false));
      let to_point=dv_sub(source_point,point);let r2=dv_dot(to_point,to_point);
      if !ds_lt(ds(4e-16),r2){continue;}
      let direct=dv_scale(to_point,ds_div(ds(1.0),ds_sqrt(r2)));
      let cr=dv_dot(normal,direct);var ce=-dv_dot(outward,direct);
      if light.material.w==1.0&&ds_lt(ce,ds(0.0)){ce=-ce;}
      if !ds_lt(ds(0.0),cr)||!ds_lt(ds(0.0),ce){continue;}
      let visibility=dv_norm(dv_sub(source_point,origin));
      if !dv_valid(visibility){return -1.0;}
      let flag=exact_low[mesh_bound_start()+arrayLength(&scene_objects)*4u+id];
      if flag==1.0{
        // Host has certified disjoint conservative source/object AABBs;
        // equality against another surface is therefore impossible.
        // Confirm the actual native source plane hit before testing blockers.
        let source_hit=precise_hit(id,origin,visibility,ds(1e-8),ds(INF));
        if source_hit.owner!=id{continue;}
        let blocked=geometry_blocked_before(origin,visibility,source_point,ds(1e-8),source_hit.t,id);
        if blocked==0u{return -1.0;}
        if blocked==1u{continue;}
      }else if flag==0.0{
        let hit=geometry_query(origin,visibility,ds(1e-8),ds(INF));
        if hit.status==0u{return -1.0;}
        if hit.owner!=id{continue;}
      }else{return -1.0;}
      let physical=ds_div(ds_mul(ds_mul(cell,cr),ce),r2);
      incident=ds_add(incident,physical);
      if cache_sample{
        let at=sample_at+4u*(row*nx+col);
        if at+4u>arrayLength(&primary_source_weights){return -1.0;}
        let half_vector=dv_norm(dv_add(view_dir,direct));
        if !dv_valid(half_vector){return -1.0;}
        primary_source_weights[at]=ds_value(physical);
        primary_source_weights[at+1u]=clamp(ds_value(cr),0.0,1.0);
        primary_source_weights[at+2u]=clamp(ds_value(dv_dot(normal,half_vector)),0.0,1.0);
        primary_source_weights[at+3u]=clamp(ds_value(dv_dot(view_dir,half_vector)),0.0,1.0);
      }
    }
  }
  return ds_value(incident);
}
@compute @workgroup_size(32)
fn spectral_prepare_mesh_primary(@builtin(global_invocation_id) id:vec3<u32>){
  let local_pixel=id.x;
  if local_pixel>=arrayLength(&primary_cache){return;}
  primary_cache[local_pixel]=PrimaryRecord();
  if !valid_scene_family(true){return;}
  let pixel=local_pixel+u32(camera.right.w);
  if pixel>=camera.image.x*camera.image.y||(camera.up.w>0.0&&local_pixel>=u32(camera.up.w)){return;}
  let base=arrayLength(&scene_objects)*16u+arrayLength(&scene_bands)*8u;
  if !mesh_metadata_valid(){return;}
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
  let first=geometry_query(eye,d,near,far);
  if first.status==0u{return;}
  let slot=source_piece_material(first);
  if first.owner!=NONE&&slot==NONE{return;}
  let many=arrayLength(&scene_objects);let layered=mesh_layered_mode();let stride=mesh_primary_stride(layered);let at=local_pixel*stride;
  if at+stride>arrayLength(&primary_source_weights){return;}
  for(var k=0u;k<stride;k++){primary_source_weights[at+k]=0.0;}
  if first.owner!=NONE&&scene_objects[first.owner].half_law.w==5.0{
    let point=dv_add(eye,dv_scale(d,first.t));
    var normal=first.normal;
    if !ds_lt(dv_dot(d,normal),ds(0.0)){normal=dv_neg(normal);}
    if !dv_valid(point)||!dv_valid(normal){return;}
    // Existing native spectral Lambertian path uses geometric normal,
    // not unsourced shading relief; exact shading normal remains in query.
    var source_slot=0u;
    for(var k=0u;k<many;k++){
      let object=scene_objects[k];
      let is_source=object.position_shape.w==3.0&&object.half_law.w==1.0;
      let cache_sample=layered&&slot>=many&&is_source;
      let sample_at=at+many+source_slot*u32(camera.eye.w)*4u;
      let weight=mesh_area_weight(point,normal,dv_neg(d),first.owner,k,cache_sample,sample_at);
      if !(weight>=0.0&&weight<=1e6){return;}
      primary_source_weights[at+k]=weight;
      if is_source{source_slot++;}
    }
  }
  primary_cache[local_pixel]=PrimaryRecord(d,first.t,first.normal,near,far,cosine,first.owner,1u,slot,first.piece,u32(layered));
}
// Conservative reciprocal opaque dielectric interface over a bounded
// diffuse substrate. n and slope alpha are explicit source hypotheses.
// Exact Fresnel, Smith masking, finite-source quadrature and shared
// visibility; no measured BRDF claim or unrepresented specular bounce.
fn dielectric_rs_rp(n:f32,cos_i:f32)->vec2<f32>{
  let ci=clamp(cos_i,0.0,1.0);
  let eta=1.0/n;let ct=sqrt(max(0.0,1.0-eta*eta*(1.0-ci*ci)));
  let rs=(ci-n*ct)/(ci+n*ct);let rp=(n*ci-ct)/(n*ci+ct);
  return vec2<f32>(rs*rs,rp*rp);
}
fn dielectric_bound(n:f32,mu:f32)->f32{
  let m=clamp(mu,0.0,1.0);
  let c0=m/sqrt(2.0*(1.0+sqrt(max(0.0,1.0-m*m))));
  let f=dielectric_rs_rp(n,c0);let r0=dielectric_rs_rp(n,1.0).y;
  return 0.5*(f.x+max(f.y,r0));
}
fn layered_direct_power(record:PrimaryRecord,local_pixel:u32,band:u32,stride:u32)->f32{
  let m=material_band(record.material_slot,band);
  let n=m.optical.y;let rho=m.optical.x;let alpha=m.source.w;
  let nv=clamp(abs(ds_value(dv_dot(record.normal,record.direction))),0.0,1.0);
  if !(nv>0.0&&alpha>0.0&&n>=1.0){return -1.0;}
  let bound_view=dielectric_bound(n,nv);
  let many=arrayLength(&scene_objects);let at=local_pixel*stride;let samples=u32(camera.eye.w);
  var source_slot=0u;var sum=0.0;
  let a2=alpha*alpha;let gv=smith_outgoing(nv,alpha);
  for(var k=0u;k<many;k++){
    let object=scene_objects[k];if object.position_shape.w!=3.0||object.half_law.w!=1.0{continue;}
    var incident=0.0;
    for(var i=0u;i<samples;i++){
      let sample_at=at+many+(source_slot*samples+i)*4u;
      if sample_at+4u>arrayLength(&primary_source_weights){return -1.0;}
      let w=primary_source_weights[sample_at];
      if w==0.0{continue;}
      let nl=primary_source_weights[sample_at+1u];let nh=primary_source_weights[sample_at+2u];let vh=primary_source_weights[sample_at+3u];
      if !(w>0.0&&nl>0.0&&nl<=1.0&&nh>=0.0&&nh<=1.0&&vh>=0.0&&vh<=1.0){return -1.0;}
      let f=dielectric_rs_rp(n,vh);let F=0.5*(f.x+f.y);
      let term=1.0+(a2-1.0)*nh*nh;
      let D=a2/(PI_AREA*term*term);
      let fs=D*gv*smith_outgoing(nl,alpha)*F/(4.0*nv*nl);
      let fd=rho/PI_AREA*(1.0-dielectric_bound(n,nl))*(1.0-bound_view);
      incident+=w*(fs+fd);
    }
    sum+=incident*material_band(k,band).source.x;
    source_slot++;
  }
  return sum;
}
@compute @workgroup_size(32)
fn spectral_trace_mesh_diffuse_cached(@builtin(global_invocation_id) id:vec3<u32>){
  let index=id.x;
  if index>=arrayLength(&spectral_pixels){return;}
  spectral_pixels[index]=SceneResult();
  if !valid_scene_family(true)||material_slot_count()==0u{return;}
  let local_pixel=index/camera.image.w;let band=index%camera.image.w;
  if local_pixel>=arrayLength(&primary_cache){return;}
  let pixel=local_pixel+u32(camera.right.w);
  if pixel>=camera.image.x*camera.image.y||(camera.up.w>0.0&&local_pixel>=u32(camera.up.w)){return;}
  let record=primary_cache[local_pixel];if record.status!=1u{return;}
  let slots=material_slot_count();let owners=arrayLength(&scene_objects);
  let b=scene_bands[band];
  if !all(b.cie.xyz>=vec3<f32>(0.0))||!all(b.cie.xyz<=vec3<f32>(2.0))||!(b.cie.w>=360.0&&b.cie.w<=830.0){return;}
  for(var k=0u;k<owners;k++){if !material_valid(k,band){return;}}
  var layered=false;
  for(var k=owners;k<slots;k++){
    if !material_phase_valid(k,band){return;}
    if material_band(k,band).source.w>0.0{layered=true;}
  }
  if record.layered_cache!=u32(layered){return;}
  var out=SceneResult(vec4<f32>(0.0,select(ds_value(ds_mul(record.t,record.cosine)),0.0,record.owner==NONE),0.0,1.0),vec4<f32>(vec3<f32>(0.0),select(f32(record.owner+1u),0.0,record.owner==NONE)));
  if record.owner==NONE{spectral_pixels[index]=out;return;}
  if record.material_slot>=slots||!(record.material_slot==record.owner||record.material_slot>=owners){return;}
  let law=scene_objects[record.owner].half_law.w;
  if record.material_slot>=owners&&(law!=5.0||material_band(record.material_slot,band).source.z!=f32(record.owner+1u)){return;}
  if !(law==0.0||law==1.0||law==5.0){return;}
  let stride=mesh_primary_stride(layered);
  var power=0.0;
  if record.material_slot>=owners&&material_band(record.material_slot,band).source.w>0.0{
    power=layered_direct_power(record,local_pixel,band,stride);
  }else{
    power=cached_opaque_power_stride(record,local_pixel,band,stride);
  }
  if !(power>=0.0&&power<=1e6){return;}
  out.data.x=power;
  // In explicit opaque heterogeneous mode (no glass), the otherwise
  // unused chord channels carry the actual per-face material slot ID.
  if slots>owners{out.data.z=f32(record.material_slot+1u);}
  out.xyz=vec4<f32>(b.cie.xyz*power,out.xyz.w);spectral_pixels[index]=out;
}
