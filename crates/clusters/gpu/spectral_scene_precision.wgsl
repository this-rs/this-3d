// Explicit high precision analytic transport: compensated high/low f32 metric
// geometry and smooth specular state. This is a separate opt-in refinement,
// not a production mesh/raster renderer or a CPU ray callback.
@group(0) @binding(9) var<storage, read> exact_low:array<f32>;
alias DS = vec2<f32>;
struct DV { h:vec3<f32>, l:vec3<f32> }
struct DH { t:DS,owner:u32,normal:DV }
struct DR { o:DV,d:DV,w:f32,cut:f32,left:u32,inside:u32,previous:u32,sample_id:u32,faces:u32 }
struct DC { reflected:DV,transmitted:DV,r:f32,t:f32 }
fn ds(x:f32)->DS{return DS(x,0.0);}
fn ds_value(x:DS)->f32{return x.x+x.y;}
// Bit-domain finite-domain round barrier. Every admitted scene metric
// is bounded far below the maximal finite f32; high/low arithmetic must
// preserve intermediate rounded values despite backend reassociation.
fn rb(x:f32)->f32{
  let u=bitcast<u32>(x);
  let mag=u&0x7fffffffu;
  // This is a finite-domain arithmetic barrier, not a clamp: a nonfinite
  // intermediate becomes a rejected NaN marker, never a plausible number.
  let rounded=min(mag,0x7f7fffffu);
  return bitcast<f32>((u&0x80000000u)|select(rounded,0x7fc00000u,mag>0x7f7fffffu));
}
fn ds_error(a:f32,b:f32,s:f32)->f32{
  let bv=rb(s-a);
  let av=rb(s-bv);
  return rb(rb(a-av)+rb(b-bv));
}
fn ds_fix(a:f32,b:f32)->DS{let s=rb(a+b);return DS(s,ds_error(a,b,s));}
fn ds_add(a:DS,b:DS)->DS{
  let s=rb(a.x+b.x);
  let e=rb(rb(ds_error(a.x,b.x,s)+a.y)+b.y);
  return ds_fix(s,e);
}
fn ds_neg(a:DS)->DS{return -a;}
fn ds_sub(a:DS,b:DS)->DS{return ds_add(a,-b);}
fn ds_mul(a:DS,b:DS)->DS{
  let p=rb(a.x*b.x);
  // Dekker split by explicit mantissa truncation, independent of whether
  // the WebGPU backend implements fma as fused multiply-add.
  let ah=bitcast<f32>(bitcast<u32>(a.x)&0xfffff000u);
  let bh=bitcast<f32>(bitcast<u32>(b.x)&0xfffff000u);
  let al=rb(a.x-ah);let bl=rb(b.x-bh);
  let e0=rb(rb(ah*bh)-p);
  let e1=rb(rb(e0+rb(ah*bl))+rb(al*bh));
  let e2=rb(e1+rb(al*bl));
  let e=rb(rb(rb(e2+rb(a.x*b.y))+rb(a.y*b.x))+rb(a.y*b.y));
  return ds_fix(p,e);
}
fn ds_div(a:DS,b:DS)->DS{
  let q=a.x/b.x;
  let rem=ds_sub(a,ds_mul(b,ds(q)));
  return ds_fix(q,rem.x/b.x);
}
fn ds_sqrt(a:DS)->DS{
  if a.x<=0.0{return ds(0.0);}
  let q=sqrt(a.x);
  let rem=ds_sub(a,ds_mul(ds(q),ds(q)));
  return ds_fix(q,rem.x/(2.0*q));
}
fn ds_lt(a:DS,b:DS)->bool{return a.x<b.x||(a.x==b.x&&a.y<b.y);}
fn ds_min(a:DS,b:DS)->DS{if ds_lt(a,b){return a;}return b;}
fn ds_max(a:DS,b:DS)->DS{if ds_lt(a,b){return b;}return a;}
fn dv(v:vec3<f32>)->DV{return DV(v,vec3<f32>(0.0));}
fn dv_get(v:DV,k:u32)->DS{return DS(v.h[k],v.l[k]);}
fn dv_make(x:DS,y:DS,z:DS)->DV{return DV(vec3<f32>(x.x,y.x,z.x),vec3<f32>(x.y,y.y,z.y));}
fn dv_value(v:DV)->vec3<f32>{return v.h+v.l;}
fn dv_valid(v:DV)->bool{return all(abs(v.h)<=vec3<f32>(INF))&&all(abs(v.l)<=vec3<f32>(INF));}
fn dv_add(a:DV,b:DV)->DV{return dv_make(ds_add(dv_get(a,0u),dv_get(b,0u)),ds_add(dv_get(a,1u),dv_get(b,1u)),ds_add(dv_get(a,2u),dv_get(b,2u)));}
fn dv_neg(v:DV)->DV{return DV(-v.h,-v.l);}
fn dv_sub(a:DV,b:DV)->DV{return dv_add(a,dv_neg(b));}
fn dv_scale(a:DV,b:DS)->DV{return dv_make(ds_mul(dv_get(a,0u),b),ds_mul(dv_get(a,1u),b),ds_mul(dv_get(a,2u),b));}
fn dv_mul(a:DV,b:DV)->DV{return dv_make(ds_mul(dv_get(a,0u),dv_get(b,0u)),ds_mul(dv_get(a,1u),dv_get(b,1u)),ds_mul(dv_get(a,2u),dv_get(b,2u)));}
fn dv_div(a:DV,b:DV)->DV{return dv_make(ds_div(dv_get(a,0u),dv_get(b,0u)),ds_div(dv_get(a,1u),dv_get(b,1u)),ds_div(dv_get(a,2u),dv_get(b,2u)));}
fn dv_dot(a:DV,b:DV)->DS{return ds_add(ds_add(ds_mul(dv_get(a,0u),dv_get(b,0u)),ds_mul(dv_get(a,1u),dv_get(b,1u))),ds_mul(dv_get(a,2u),dv_get(b,2u)));}
fn dv_norm(a:DV)->DV{return dv_scale(a,ds_div(ds(1.0),ds_sqrt(dv_dot(a,a))));}
fn dv_cross(a:DV,b:DV)->DV{return dv_make(ds_sub(ds_mul(dv_get(a,1u),dv_get(b,2u)),ds_mul(dv_get(a,2u),dv_get(b,1u))),ds_sub(ds_mul(dv_get(a,2u),dv_get(b,0u)),ds_mul(dv_get(a,0u),dv_get(b,2u))),ds_sub(ds_mul(dv_get(a,0u),dv_get(b,1u)),ds_mul(dv_get(a,1u),dv_get(b,0u))));}
fn low3(i:u32)->vec3<f32>{return vec3<f32>(exact_low[i],exact_low[i+1u],exact_low[i+2u]);}
fn precise_identity_rotation(id:u32)->bool{
  let q=scene_objects[id].rotation;let i=id*16u+8u;
  return all(q.xyz==vec3<f32>(0.0))&&all(low3(i)==vec3<f32>(0.0))&&abs(q.w)==1.0&&exact_low[i+3u]==0.0;
}
fn precise_rotate(id:u32,v:DV,invert:bool)->DV{
  if precise_identity_rotation(id){return v;}
  let o=scene_objects[id];let i=id*16u+8u;
  var q=DV(o.rotation.xyz,low3(i));
  if invert{q=dv_neg(q);}
  let qw=DS(o.rotation.w,exact_low[i+3u]);
  let t=dv_scale(dv_cross(q,v),ds(2.0));
  return dv_add(dv_add(v,dv_scale(t,qw)),dv_cross(q,t));
}
fn precise_position(id:u32)->DV{return DV(scene_objects[id].position_shape.xyz,low3(id*16u));}
fn precise_half(id:u32)->DV{return DV(scene_objects[id].half_law.xyz,low3(id*16u+4u));}
fn precise_world_box(id:u32,origin:DV,dir:DV,min_t:DS,max_t:DS)->DH{
  let obj=scene_objects[id];let none=DH(max_t,NONE,dv(vec3<f32>(0.0)));
  let centre=precise_position(id);let extents=precise_half(id);
  let mn=dv_sub(centre,extents);let mx=dv_add(centre,extents);
  var lo=ds(-INF);var hi=ds(INF);var near_axis=0u;var far_axis=0u;
  for(var k=0u;k<3u;k++){
    let axis=dv_get(dir,k);let point=dv_get(origin,k);
    if axis.x==0.0&&axis.y==0.0{
      if ds_lt(point,dv_get(mn,k))||ds_lt(dv_get(mx,k),point){return none;}
    }else{
      let a=ds_div(ds_sub(dv_get(mn,k),point),axis);let b=ds_div(ds_sub(dv_get(mx,k),point),axis);
      let low=ds_min(a,b);let high=ds_max(a,b);
      if ds_lt(lo,low){lo=low;near_axis=k;}
      if ds_lt(high,hi){hi=high;far_axis=k;}
      if ds_lt(hi,lo)||!ds_lt(lo,max_t)||ds_lt(hi,min_t){return none;}
    }
  }
  var t=ds(0.0);var n=dv(vec3<f32>(0.0));
  if !ds_lt(lo,min_t)&&ds_lt(lo,max_t){t=lo;n.h[near_axis]=-sign(dir.h[near_axis]);}
  else if !ds_lt(hi,min_t)&&ds_lt(hi,max_t){t=hi;n.h[far_axis]=sign(dir.h[far_axis]);}
  else{return none;}
  let angle=dv_dot(dir,n);
  if obj.half_law.w==2.0{if abs(ds_value(angle))<=1e-12{return none;}}
  else if obj.material.w==0.0&&!ds_lt(angle,ds(0.0)){return none;}
  return DH(t,id,n);
}
fn precise_hit(id:u32,origin:DV,dir:DV,min_t:DS,max_t:DS)->DH{
  let obj=scene_objects[id];let none=DH(max_t,NONE,dv(vec3<f32>(0.0)));
  if obj.position_shape.w==2.0&&precise_identity_rotation(id){return precise_world_box(id,origin,dir,min_t,max_t);}
  let semiaxes=precise_half(id);
  let p=dv_div(precise_rotate(id,dv_sub(origin,precise_position(id)),true),semiaxes);
  let d=dv_div(precise_rotate(id,dir,true),semiaxes);
  var t=ds(0.0);var n=dv(vec3<f32>(0.0));
  if obj.position_shape.w==1.0{
    let a=dv_dot(d,d);
    if a.x<=0.0{return none;}
    let center=ds_div(-dv_dot(p,d),a);
    let closest=dv_add(p,dv_scale(d,center));
    let chord=ds_sub(ds(1.0),dv_dot(closest,closest));
    if ds_lt(chord,ds(0.0)){return none;}
    let dt=ds_sqrt(ds_div(chord,a));let lo=ds_sub(center,dt);let hi=ds_add(center,dt);
    if !ds_lt(lo,min_t)&&ds_lt(lo,max_t){t=lo;n=dv_sub(closest,dv_scale(d,dt));}
    else if !ds_lt(hi,min_t)&&ds_lt(hi,max_t){t=hi;n=dv_add(closest,dv_scale(d,dt));}
    else{return none;}
  }else if obj.position_shape.w==2.0{
    var lo=ds(-INF);var hi=ds(INF);var near_axis=0u;var far_axis=0u;
    for(var k=0u;k<3u;k++){
      let axis=dv_get(d,k);let point=dv_get(p,k);
      if axis.x==0.0&&axis.y==0.0{
        if abs(ds_value(point))>1.0{return none;}
      }else{
        let a=ds_div(ds_sub(ds(-1.0),point),axis);let b=ds_div(ds_sub(ds(1.0),point),axis);
        let low=ds_min(a,b);let high=ds_max(a,b);
        if ds_lt(lo,low){lo=low;near_axis=k;}
        if ds_lt(high,hi){hi=high;far_axis=k;}
        if ds_lt(hi,lo)||!ds_lt(lo,max_t)||ds_lt(hi,min_t){return none;}
      }
    }
    if !ds_lt(lo,min_t)&&ds_lt(lo,max_t){t=lo;n.h[near_axis]=-sign(d.h[near_axis]);}
    else if !ds_lt(hi,min_t)&&ds_lt(hi,max_t){t=hi;n.h[far_axis]=sign(d.h[far_axis]);}
    else{return none;}
  }else if obj.position_shape.w==3.0{
    let dy=dv_get(d,1u);
    if dy.x==0.0&&dy.y==0.0{return none;}
    t=ds_div(-dv_get(p,1u),dy);
    if ds_lt(t,min_t)||!ds_lt(t,max_t){return none;}
    let h=dv_add(p,dv_scale(d,t));
    if ds_lt(ds(1.0),dv_get(h,0u))||ds_lt(dv_get(h,0u),ds(-1.0))||ds_lt(ds(1.0),dv_get(h,2u))||ds_lt(dv_get(h,2u),ds(-1.0)){return none;}
    n=dv(vec3<f32>(0.0,1.0,0.0));
  }else{return none;}
  let world=precise_rotate(id,dv_norm(dv_div(n,semiaxes)),false);
  let angle=dv_dot(dir,world);
  if obj.half_law.w==2.0{
    if abs(ds_value(angle))<=1e-12{return none;}
  }else if obj.material.w==0.0&&!ds_lt(angle,ds(0.0)){return none;}
  return DH(t,id,world);
}
fn precise_nearest(origin:DV,dir:DV,min_t:DS,max_t:DS)->DH{
  var h=DH(max_t,NONE,dv(vec3<f32>(0.0)));
  for(var k=0u;k<arrayLength(&scene_objects);k++){
    let own=precise_hit(k,origin,dir,min_t,h.t);
    if own.owner!=NONE{h=own;}
  }return h;
}
fn precise_mirror(d:DV,n:DV)->DV{return dv_sub(d,dv_scale(n,ds_mul(ds(2.0),dv_dot(d,n))));}
fn precise_cross(d:DV,n:DV,from_index:DS,to_index:DS)->DC{
  let ci=ds_min(ds(1.0),ds_max(ds(0.0),-dv_dot(d,n)));
  let eta=ds_div(from_index,to_index);
  let ct2=ds_sub(ds(1.0),ds_mul(ds_mul(eta,eta),ds_sub(ds(1.0),ds_mul(ci,ci))));
  let reflected=precise_mirror(d,n);
  if !ds_lt(ds(0.0),ct2){return DC(reflected,dv(vec3<f32>(0.0)),1.0,0.0);}
  let ct=ds_sqrt(ct2);
  let a=ds_mul(from_index,ci);let b=ds_mul(to_index,ct);
  let c=ds_mul(to_index,ci);let e=ds_mul(from_index,ct);
  let rs=ds_div(ds_sub(a,b),ds_add(a,b));let rp=ds_div(ds_sub(c,e),ds_add(c,e));
  let r=ds_value(ds_mul(ds(0.5),ds_add(ds_mul(rs,rs),ds_mul(rp,rp))));
  let transmitted=dv_norm(dv_add(dv_scale(d,eta),dv_scale(n,ds_sub(ds_mul(eta,ci),ct))));
  return DC(reflected,transmitted,r,1.0-r);
}
fn precise_origin(point:DV,n:DV,side:f32)->DV{return dv_add(point,dv_scale(n,ds(side*1e-8)));}
@compute @workgroup_size(32)
fn spectral_trace_precise(@builtin(global_invocation_id) id:vec3<u32>){
  let index=id.x;
  if index>=arrayLength(&spectral_pixels)||!valid_scene(){return;}
  let local_pixel=index/camera.image.w;let band=index%camera.image.w;
  let pixel=local_pixel+u32(camera.right.w);
  if pixel>=camera.image.x*camera.image.y||(camera.up.w>0.0&&local_pixel>=u32(camera.up.w)){return;}
  let base=arrayLength(&scene_objects)*16u+arrayLength(&scene_bands)*8u;
  if arrayLength(&exact_low)!=base+20u{spectral_pixels[index]=SceneResult();return;}
  let b=scene_bands[band];
  if !material_table_valid(){spectral_pixels[index]=SceneResult();return;}
  for(var k=0u;k<arrayLength(&scene_objects);k++){if !material_valid(k,band){spectral_pixels[index]=SceneResult();return;}}
  if !all(b.optical.xy>=vec2<f32>(0.1))||!all(b.optical.xy<=vec2<f32>(10.0))||!(b.optical.z>=1e-4&&b.optical.z<=20.0)||!(b.optical.w>=0.0&&b.optical.w<=1e6)||!all(b.cie.xyz>=vec3<f32>(0.0))||!all(b.cie.xyz<=vec3<f32>(2.0))||!(b.cie.w>=360.0&&b.cie.w<=830.0){spectral_pixels[index]=SceneResult();return;}
  let x=pixel%camera.image.x;let y=pixel/camera.image.x;
  let px=f32(x)+0.5-0.5*f32(camera.image.x);
  let py=0.5*f32(camera.image.y)-(f32(y)+0.5);
  let eye=DV(camera.eye.xyz,low3(base));let forward=DV(camera.forward.xyz,low3(base+4u));
  let right=DV(camera.right.xyz,low3(base+8u));let up=DV(camera.up.xyz,low3(base+12u));
  let tangent=DS(camera.clip.x,exact_low[base+16u]);
  let camera_scale=ds_div(ds(0.5*f32(camera.image.y)),tangent);
  let d=dv_norm(dv_add(dv_add(dv_scale(forward,camera_scale),dv_scale(right,ds(px))),dv_scale(up,ds(py))));
  if !dv_valid(eye)||!dv_valid(d){spectral_pixels[index]=SceneResult();return;}
  let cosine=dv_dot(d,forward);
  let near=ds_div(DS(camera.clip.y,exact_low[base+17u]),cosine);
  let far=ds_div(DS(camera.clip.z,exact_low[base+18u]),cosine);
  let first=precise_nearest(eye,d,near,far);
  let old=spectral_pixels[index];
  // Admission rule selects every specular primary for refinement; a source
  // identity mismatch or refused low result is also recomputed. Diffuse
  // paths with the same independent analytic primary remain fast.
  if first.owner!=NONE&&old.data.w==1.0&&old.xyz.w==f32(first.owner+1u){
    let law=scene_objects[first.owner].half_law.w;
    if law==0.0||law==1.0||law==5.0{return;}
  }
  transport_precise(index,x,y,eye,d,near,far,cosine,first,b,band);
}
fn transport_precise(index:u32,x:u32,y:u32,eye:DV,d:DV,near:DS,far:DS,cosine:DS,first:DH,b:SceneBand,band:u32){
  var out=SceneResult(vec4<f32>(0.0,select(ds_value(ds_mul(first.t,cosine)),0.0,first.owner==NONE),0.0,1.0),vec4<f32>(vec3<f32>(0.0),select(f32(first.owner+1u),0.0,first.owner==NONE)));
  if first.owner==NONE{spectral_pixels[index]=out;return;}
  let seed=mixed_bits(x^mixed_bits(y^mixed_bits(0u)));
  var stack:array<DR,64>;
  var count=1u;var radiance=0.0;var steps=0u;
  stack[0]=DR(eye,d,1.0,1.0,13u,NONE,NONE,NONE,0u);
  loop{
    if count==0u{break;}
    if steps>=4096u{out.data.w=0.0;spectral_pixels[index]=out;return;}
    steps++;count--;let ray=stack[count];
    if !dv_valid(ray.o)||!dv_valid(ray.d){out.data.w=0.0;spectral_pixels[index]=out;return;}
    let primary=ray.previous==NONE;
    var mn=ds(1e-8);var mx=ds(INF);if primary{mn=near;mx=far;}
    var hit=first;
    if !primary{hit=precise_nearest(ray.o,ray.d,mn,mx);}
    if hit.owner==NONE{if ray.inside!=NONE{out.data.w=0.0;spectral_pixels[index]=out;return;}continue;}
    if ray.inside!=NONE&&hit.owner!=ray.inside{out.data.w=0.0;spectral_pixels[index]=out;return;}
    let object=scene_objects[hit.owner];let law=object.half_law.w;let mat=material_band(hit.owner,band);
    let entering=ds_lt(dv_dot(ray.d,hit.normal),ds(0.0));
    var normal=hit.normal;if !entering{normal=dv_neg(normal);}
    let point=dv_add(ray.o,dv_scale(ray.d,hit.t));
    if !dv_valid(point)||!dv_valid(normal){out.data.w=0.0;spectral_pixels[index]=out;return;}
    var throughput=ray.w;if ray.inside!=NONE{throughput*=exp(-material_band(ray.inside,band).optical.w*ds_value(hit.t));}
    if law==0.0{continue;}
    if law==1.0{
      if camera.eye.w>0.0&&ray.previous!=NONE&&object.position_shape.w==3.0&&scene_objects[ray.previous].half_law.w==4.0{continue;}
      radiance+=throughput*mat.source.x;continue;
    }
    if law==5.0{radiance+=throughput*material_area(b,band,dv_value(point),dv_value(normal),dv_value(ray.d),hit.owner,0.0,false);continue;}
    if law==2.0{
      if entering!=(ray.inside==NONE){out.data.w=0.0;spectral_pixels[index]=out;return;}
      let glass=DS(mat.optical.y,mat.source.y);var n_from=glass;var n_to=ds(1.0);
      if entering{n_from=ds(1.0);n_to=glass;}
      let c=precise_cross(ray.d,normal,n_from,n_to);
      if primary&&c.t>0.0{
        let next=precise_nearest(precise_origin(point,normal,-1.0),c.transmitted,ds(1e-8),ds(INF));
        if next.owner!=hit.owner||ds_value(next.t)<=0.0{out.data.w=0.0;spectral_pixels[index]=out;return;}
        out.data.z=ds_value(next.t);
      }
      if ray.left==0u{continue;}
      if c.t>0.0&&ray.cut*c.t>=1e-5{
        if count>=64u{out.data.w=0.0;spectral_pixels[index]=out;return;}
        stack[count]=DR(precise_origin(point,normal,-1.0),c.transmitted,throughput*c.t,ray.cut*c.t,ray.left-1u,select(NONE,hit.owner,entering),hit.owner,ray.sample_id,ray.faces);count++;
      }
      if c.r>0.0&&ray.cut*c.r>=1e-5{
        if count>=64u{out.data.w=0.0;spectral_pixels[index]=out;return;}
        stack[count]=DR(precise_origin(point,normal,1.0),c.reflected,throughput*c.r,ray.cut*c.r,ray.left-1u,ray.inside,hit.owner,ray.sample_id,ray.faces);count++;
      }
    }else{
      let rough=law==4.0;let alpha=object.material.y*object.material.y;
      if rough&&camera.eye.w>0.0{radiance+=throughput*material_area(b,band,dv_value(point),dv_value(normal),dv_value(ray.d),hit.owner,alpha,true);}
      if ray.left<=1u{continue;}
      let first_sample=select(0u,ray.sample_id,ray.sample_id!=NONE&&rough);
      let many=select(1u,camera.image.z,rough&&ray.sample_id==NONE);
      for(var k=0u;k<many;k++){
        let own=first_sample+k;var facet=normal;var sample_id=ray.sample_id;var faces=ray.faces;
        if rough{
          // Native VNDF sampling keeps the established deterministic f32
          // transcendentals. The subsequent path geometry stays high/low.
          facet=dv_norm(dv(visible_facet(dv_value(normal),-dv_value(ray.d),alpha,sample_facet(seed,own,faces))));
          sample_id=own;faces++;
        }
        let dir=precise_mirror(ray.d,facet);
        let outgoing=ds_value(dv_dot(normal,dir));
        if outgoing<=0.0{continue;}
        let ci=clamp(-ds_value(dv_dot(ray.d,facet)),0.0,1.0);
        let rsrp=conductor(1.0,mat.optical.y,mat.optical.z,ci);
        let power=0.5*(rsrp.x+rsrp.y)*select(1.0,smith_outgoing(outgoing,alpha),rough);
        if !(power>=0.0&&power<=1.000002){out.data.w=0.0;spectral_pixels[index]=out;return;}
        if ray.cut*power<1e-5{continue;}
        if count>=64u{out.data.w=0.0;spectral_pixels[index]=out;return;}
        stack[count]=DR(precise_origin(point,normal,1.0),dir,throughput*power/f32(many),ray.cut*power,ray.left-2u,NONE,hit.owner,sample_id,faces);count++;
      }
    }
  }
  if !(radiance>=0.0&&radiance<=1e6){out.data.w=0.0;spectral_pixels[index]=out;return;}
  out.data.x=radiance;out.xyz=vec4<f32>(b.cie.xyz*radiance,out.xyz.w);spectral_pixels[index]=out;
}
