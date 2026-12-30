// Bounded opt-in analytic SceneV2 ray witness. Concatenated after the exact
// spectral_interface_probe.wgsl. Objects are exported from the CPU admitted
// scene, not inferred from RGB primary depth. No production renderer switch.
struct SceneObject {
  position_shape: vec4<f32>, // exact metric position, shape: 1 sphere, 2 box, 3 plane
  half_law: vec4<f32>, // positive metric half extents, law: 0 black 1 emitter 2 glass 3 metal 4 rough metal 5 Lambertian
  rotation: vec4<f32>, // x,y,z,w admitted rotation
  material: vec4<f32>, // source power scale or Lambertian rho, roughness, absorption m^-1, two-sided
}
struct SceneBand {
  optical: vec4<f32>, // nGlass,nAl,kAl,weighted source radiance
  cie: vec4<f32>,
}
struct SceneCamera {
  eye: vec4<f32>, // w = finite-source quadrature count (0 disables)
  forward: vec4<f32>,
  right: vec4<f32>,
  up: vec4<f32>,
  image: vec4<u32>, // width,height,facets,band count
  clip: vec4<f32>, // tan half fov, near, far, epsilon
}
struct SceneRay {
  o: vec3<f32>, d: vec3<f32>, contribution: f32, cutoff_weight: f32,
  remaining: u32, inside: u32, previous: u32, point: u32, faces: u32,
}
struct SceneHit {t:f32, owner:u32, normal:vec3<f32>}
struct SceneResult {
  data: vec4<f32>, // scalar linear radiance, first depth, first actual glass chord, status (1 admitted; 0 refused)
  xyz: vec4<f32>, // linear observer XYZ, first owner id as f32
}
struct ScenePixel {
  xyz: vec4<f32>, // status in w
  identity: vec4<f32>, // first owner, depth, min and max direct refracted chord across the bands
}
@group(0) @binding(4) var<storage, read> scene_objects:array<SceneObject>;
@group(0) @binding(5) var<storage, read> scene_bands:array<SceneBand>;
@group(0) @binding(6) var<storage, read> camera:SceneCamera;
@group(0) @binding(7) var<storage, read_write> spectral_pixels:array<SceneResult>;
@group(0) @binding(8) var<storage, read_write> scene_pixels:array<ScenePixel>;
const NONE = 0xffffffffu;
const INF = 1e20;

// Accumulate the three exact binary32 product residuals plus two-sum
// residuals, not an arbitrary geometric tolerance. Geometry still stores
// world metres in binary32; this targets arithmetic cancellation only.
fn sum_error(a:f32,b:f32,s:f32)->f32{
  let bv=s-a;
  return (a-(s-bv))+(b-bv);
}
fn stable_dot(a:vec3<f32>,b:vec3<f32>)->f32{
  let p=a*b;
  let e=fma(a,b,-p);
  let u=p.x+p.y;let v=u+p.z;
  return v+(sum_error(p.x,p.y,u)+sum_error(u,p.z,v)+e.x+e.y+e.z);
}
fn stable_normalize(v:vec3<f32>)->vec3<f32>{
  return v/sqrt(stable_dot(v,v));
}
// Scene-only stable smooth dielectric interface. Reuses the existing
// admission and Fresnel law; compensation controls cancellation near
// long specular paths. No clipping or changed critical-angle threshold.
fn scene_dielectric(s:Sample)->Result{
  var r:Result;
  if !valid(s){return r;}
  let i=s.incident.xyz;let n=s.normal.xyz;
  let n_from=s.indices.x;let n_to=s.indices.y;
  let ci=clamp(-stable_dot(i,n),0.0,1.0);
  r.reflected=vec4<f32>(fma(vec3<f32>(2.0*ci),n,i),1.0);
  if n_from==n_to{r.transmitted=vec4<f32>(i,1.0);r.optical.w=1.0;return r;}
  let eta=n_from/n_to;
  let ct2=fma(-eta*eta,fma(-ci,ci,1.0),1.0);
  if ct2<=0.0{r.power.x=1.0;r.reflected.w=2.0;return r;}
  let ct=sqrt(ct2);
  let rs=(n_from*ci-n_to*ct)/(n_from*ci+n_to*ct);
  let rp=(n_to*ci-n_from*ct)/(n_to*ci+n_from*ct);
  let power=0.5*(rs*rs+rp*rp);
  r.power.x=power;r.optical.w=1.0-power;
  r.transmitted=vec4<f32>(stable_normalize(fma(vec3<f32>(fma(eta,ci,-ct)),n,eta*i)),1.0);
  return r;
}
fn rotate_q(q:vec4<f32>,v:vec3<f32>)->vec3<f32> {
  let t=2.0*cross(q.xyz,v);
  return v+q.w*t+cross(q.xyz,t);
}
fn inv_rotate(q:vec4<f32>,v:vec3<f32>)->vec3<f32> {
  return rotate_q(vec4<f32>(-q.xyz,q.w),v);
}
// Same unit-solid ray parameter and closest-point sphere roots as
// optics::Object::intersect; no normalization of local ray.
fn intersect_object(o:SceneObject,world_o:vec3<f32>,world_d:vec3<f32>,min_t:f32,max_t:f32,id:u32)->SceneHit {
  let none=SceneHit(max_t,NONE,vec3<f32>(0.0));
  let p=inv_rotate(o.rotation,world_o-o.position_shape.xyz)/o.half_law.xyz;
  let d=inv_rotate(o.rotation,world_d)/o.half_law.xyz;
  var t=0.0;var normal=vec3<f32>(0.0);
  if o.position_shape.w==1.0 {
    let a=stable_dot(d,d);
    if !(a>0.0){return none;}
    let center=-stable_dot(p,d)/a;
    let closest=fma(vec3<f32>(center),d,p);
    let chord=1.0-stable_dot(closest,closest);
    if chord<0.0{return none;}
    let dt=sqrt(chord/a);
    let enter=center-dt;let leave=center+dt;
    if enter>=min_t&&enter<max_t{t=enter;}else if leave>=min_t&&leave<max_t{t=leave;}else{return none;}
    // Evaluate the surface point at the local closest-point root,
    // reducing cancellation of distant world origins before reflection.
    normal=fma(vec3<f32>(select(dt,-dt,t==enter)),d,closest);
  } else if o.position_shape.w==2.0 {
    var enter=-INF;var exit=INF;var near_axis=0u;var far_axis=0u;
    for(var k=0u;k<3u;k++){
      if d[k]==0.0{if abs(p[k])>1.0{return none;}}
      else {
        let a=(-1.0-p[k])/d[k];let b=(1.0-p[k])/d[k];
        if min(a,b)>enter{enter=min(a,b);near_axis=k;}
        if max(a,b)<exit{exit=max(a,b);far_axis=k;}
        if enter>exit||enter>=max_t||exit<min_t{return none;}
      }
    }
    if enter>=min_t&&enter<max_t{t=enter;normal[near_axis]=-sign(d[near_axis]);}
    else if exit>=min_t&&exit<max_t{t=exit;normal[far_axis]=sign(d[far_axis]);}
    else{return none;}
  }else if o.position_shape.w==3.0{
    if d.y==0.0{return none;}
    t=-p.y/d.y;
    if !(t>=min_t&&t<max_t){return none;}
    let q=p+t*d;
    if abs(q.x)>1.0||abs(q.z)>1.0{return none;}
    normal=vec3<f32>(0.0,1.0,0.0);
  }else{return none;}
  let outward=rotate_q(o.rotation,stable_normalize(normal/o.half_law.xyz));
  let angle=stable_dot(world_d,outward);
  if o.half_law.w==2.0{if abs(angle)<=1e-7{return none;}}
  else if o.material.w==0.0&&angle>=0.0{return none;}
  return SceneHit(t,id,outward);
}
// This ray carries its exact analytic boundary identity, not merely a
// rounded world point. Convex spheres cannot be intersected again by an
// exterior-reflected/exited ray. For the interior ray, t=0 is the known
// root and the second root follows directly from the unit-sphere equation.
fn sphere_boundary_exit(o:SceneObject,world_o:vec3<f32>,world_d:vec3<f32>,minimum:f32,maximum:f32,id:u32)->SceneHit{
  let none=SceneHit(maximum,NONE,vec3<f32>(0.0));
  let p=stable_normalize(inv_rotate(o.rotation,world_o-o.position_shape.xyz)/o.half_law.xyz);
  let d=inv_rotate(o.rotation,world_d)/o.half_law.xyz;
  let a=stable_dot(d,d);
  if !(a>0.0){return none;}
  let t=-2.0*stable_dot(p,d)/a;
  if !(t>=minimum&&t<maximum){return none;}
  let normal=rotate_q(o.rotation,stable_normalize((p+d*t)/o.half_law.xyz));
  if !(stable_dot(world_d,normal)>0.0){return none;}
  return SceneHit(t,id,normal);
}
fn nearest(o:vec3<f32>,d:vec3<f32>,minimum:f32,maximum:f32,previous:u32,inside:u32)->SceneHit{
  var hit=SceneHit(maximum,NONE,vec3<f32>(0.0));
  for(var k=0u;k<arrayLength(&scene_objects);k++){
    // Bias only excludes the numerical zero-length self intersection; no
    // other object's near hit is removed. Exact closed chord is measured
    // from the previous world point, not an offset ray or fixed thickness.
    if k==previous&&scene_objects[k].position_shape.w==1.0&&scene_objects[k].half_law.w==2.0 {
      if inside==k {
        let own=sphere_boundary_exit(scene_objects[k],o,d,minimum,hit.t,k);
        if own.owner!=NONE{hit=own;}
      }
      continue;
    }
    let low=select(minimum,max(minimum,camera.clip.w),k==previous);
    let own=intersect_object(scene_objects[k],o,d,low,hit.t,k);
    if own.owner!=NONE{hit=own;}
  }
  return hit;
}
const PI_AREA=3.141592653589793;
fn rough_direct_brdf(b:SceneBand,ray_d:vec3<f32>,normal:vec3<f32>,light:vec3<f32>,alpha:f32)->f32{
  let view=-ray_d;
  let nv=stable_dot(view,normal);let nl=stable_dot(light,normal);
  if nv<=0.0||nl<=0.0{return 0.0;}
  let both=view+light;
  if stable_dot(both,both)==0.0{return 0.0;}
  let h=stable_normalize(both);
  let nh=clamp(stable_dot(normal,h),0.0,1.0);let a2=alpha*alpha;
  let term=1.0+nh*nh*(a2-1.0);
  let distribution=a2/(PI_AREA*term*term);
  let rsrp=conductor(1.0,b.optical.y,b.optical.z,clamp(-stable_dot(ray_d,h),0.0,1.0));
  return (0.5*(rsrp.x+rsrp.y))*distribution*smith_outgoing(nv,alpha)*smith_outgoing(nl,alpha)/(4.0*nv*nl);
}
// Receiver is a proved analytic convex sphere/box or plane; sample leaves
// its exact boundary outward, so it cannot hit this owner again. No
// world-scale f32 epsilon or exclusion of any unrelated blocker.
fn area_visible(point:vec3<f32>,dir:vec3<f32>,receiver:u32,emitter:u32)->bool{
  var first=SceneHit(INF,NONE,vec3<f32>(0.0));
  for(var k=0u;k<arrayLength(&scene_objects);k++){
    if k==receiver{continue;}
    let own=intersect_object(scene_objects[k],point,dir,0.0,first.t,k);
    if own.owner!=NONE{first=own;}
  }
  return first.owner==emitter;
}
fn area_weight(b:SceneBand,point:vec3<f32>,normal:vec3<f32>,ray_d:vec3<f32>,receiver:u32,id:u32,alpha:f32,rough:bool)->f32{
  let count=u32(camera.eye.w);
  if count==0u||id==receiver{return 0.0;}
  let light=scene_objects[id];
  if light.position_shape.w!=3.0||light.half_law.w!=1.0{return 0.0;}
  let nx=select(8u,4u,count==16u);let ny=count/nx;
  let outward=rotate_q(light.rotation,vec3<f32>(0.0,1.0,0.0));
  let cell=4.0*light.half_law.x*light.half_law.z/f32(count);
  var incident=0.0;
  for(var row=0u;row<ny;row++){
    let v=2.0*(f32(row)+0.5)/f32(ny)-1.0;
    for(var col=0u;col<nx;col++){
      let u=2.0*(f32(col)+0.5)/f32(nx)-1.0;
      let sample_point=light.position_shape.xyz+rotate_q(light.rotation,vec3<f32>(u,0.0,v)*light.half_law.xyz);
      let to=sample_point-point;let r2=stable_dot(to,to);
      if r2<=4e-16{continue;}
      let dir=to/sqrt(r2);
      let cr=stable_dot(normal,dir);let ce0=-stable_dot(outward,dir);
      let ce=select(ce0,abs(ce0),light.material.w==1.0);
      if cr<=0.0||ce<=0.0||!area_visible(point,dir,receiver,id){continue;}
      let weight=cell*cr*ce/r2;
      if rough{incident+=rough_direct_brdf(b,ray_d,normal,dir,alpha)*weight;}
      else{incident+=weight;}
    }
  }
  return incident;
}
fn area_light(b:SceneBand,point:vec3<f32>,normal:vec3<f32>,ray_d:vec3<f32>,receiver:u32,rho:f32,alpha:f32,rough:bool)->f32{
  var sum=0.0;
  for(var id=0u;id<arrayLength(&scene_objects);id++){
    sum+=area_weight(b,point,normal,ray_d,receiver,id,alpha,rough)*scene_objects[id].material.x*b.optical.w;
  }
  return select(sum*rho/PI_AREA,sum,rough);
}
fn mixed_bits(h0:u32)->u32{
  var h=(h0^(h0>>16u))*0x7feb352du;
  h=(h^(h>>15u))*0x846ca68bu;
  return h^(h>>16u);
}
fn even_direction(dim:u32,point:u32)->u32{
  var v0=0u;var v1=0u;var v2=0u;var sum=0u;
  for(var bit=0u;bit<32u;bit++){
    var v=0u;
    if dim==0u{v=1u<<(31u-bit);}
    else if dim==1u{v=select(v0^(v0>>1u),1u<<31u,bit==0u);}
    else if dim==2u{
      if bit==0u{v=1u<<31u;}else if bit==1u{v=3u<<30u;}else{v=v1^(v1>>2u)^v0;}
    }else{
      if bit==0u{v=1u<<31u;}else if bit==1u{v=3u<<30u;}else if bit==2u{v=1u<<29u;}else{v=v2^(v2>>3u)^v1;}
    }
    if ((point>>bit)&1u)!=0u{sum^=v;}
    v2=v1;v1=v0;v0=v;
  }
  return sum;
}
fn sample_facet(pixel:u32,point:u32,faces:u32)->vec2<f32>{
  let first=2u*(faces%2u);
  let u0=even_direction(first,point)+mixed_bits(pixel^mixed_bits(2u*faces));
  let u1=even_direction(first+1u,point)+mixed_bits(pixel^mixed_bits(2u*faces+1u));
  return min(vec2<f32>(f32(u0),f32(u1))/4294967296.0,vec2<f32>(0.99999994));
}
// CPU optics::facets::facet, same visible normal sampling transform.
fn visible_facet(n:vec3<f32>,view:vec3<f32>,alpha:f32,u:vec2<f32>)->vec3<f32>{
  let s=select(1.0,-1.0,n.z+0.3*n.x+0.17*n.y<0.0);
  let a=-1.0/(s+n.z);let b=n.x*n.y*a;
  let x=vec3<f32>(1.0+s*n.x*n.x*a,s*b,-s*n.x);
  let y=vec3<f32>(b,s+n.y*n.y*a,-n.y);
  let seen=stable_normalize(vec3<f32>(stable_dot(view,x)*alpha,stable_dot(view,y)*alpha,stable_dot(view,n)));
  let turn=6.283185307179586*u.x;
  let up=(1.0-u.y)*(1.0+seen.z)-seen.z;
  let side=sqrt(max(1.0-up*up,0.0));
  let h=seen+vec3<f32>(side*cos(turn),side*sin(turn),up);
  return stable_normalize(x*(h.x*alpha)+y*(h.y*alpha)+n*max(h.z,0.0));
}
fn beam(o:vec3<f32>,d:vec3<f32>,weight:f32,cutoff:f32,remaining:u32,inside:u32,previous:u32,point:u32,faces:u32)->SceneRay{
 return SceneRay(o,d,weight,cutoff,remaining,inside,previous,point,faces);
}
fn valid_scene_family(mesh_mode:bool)->bool{
 if camera.image.x==0u||camera.image.y==0u||!(camera.image.z==16u||camera.image.z==32u)||camera.image.w!=arrayLength(&scene_bands)||camera.image.w==0u||camera.image.w>471u||arrayLength(&scene_objects)==0u||arrayLength(&scene_objects)>64u{return false;}
 if !(camera.eye.w==0.0||camera.eye.w==16.0||camera.eye.w==32.0||camera.eye.w==64.0){return false;}
 for(var i=0u;i<arrayLength(&scene_objects);i++){
  let o=scene_objects[i];
  if o.half_law.w==5.0&&(camera.eye.w==0.0||o.material.x>1.0){return false;}
  if o.position_shape.w==3.0&&o.half_law.w==2.0{return false;}
  if mesh_mode&&!(o.half_law.w==0.0||o.half_law.w==1.0||o.half_law.w==5.0){return false;}
  let mesh_shape=mesh_mode&&o.position_shape.w==6.0;
  let min_half=select(0.005,1e-6,mesh_shape);
  if !(o.position_shape.w==1.0||o.position_shape.w==2.0||o.position_shape.w==3.0||mesh_shape)|| !all(o.half_law.xyz>=vec3<f32>(min_half))||!all(o.half_law.xyz<=vec3<f32>(100.0))||!(abs(dot(o.rotation,o.rotation)-1.0)<=2e-5)||
     !(o.half_law.w==0.0||o.half_law.w==1.0||o.half_law.w==2.0||o.half_law.w==3.0||o.half_law.w==4.0||o.half_law.w==5.0)||!(o.material.x>=0.0&&o.material.x<=1000.0)||!(o.material.y>=0.0&&o.material.y<=1.0)||!(o.material.z>=0.0&&o.material.z<=1e6)||!(o.material.w==0.0||o.material.w==1.0){return false;}
 }
 return true;
}
fn valid_scene()->bool{return valid_scene_family(false);}
@compute @workgroup_size(32)
fn spectral_trace_scene(@builtin(global_invocation_id) id:vec3<u32>){
 let index=id.x;
 if index>=arrayLength(&spectral_pixels){return;}
 spectral_pixels[index]=SceneResult();
 if !valid_scene(){return;}
 let local_pixel=index/camera.image.w;let band=index%camera.image.w;
 // A tile has local storage, while camera and Sobol identity stay global.
 let pixel=local_pixel+u32(camera.right.w);
 if pixel>=camera.image.x*camera.image.y||(camera.up.w>0.0&&local_pixel>=u32(camera.up.w)){return;}
 let b=scene_bands[band];
 if !all(b.optical.xy>=vec2<f32>(0.1))||!all(b.optical.xy<=vec2<f32>(10.0))||!(b.optical.z>=1e-4&&b.optical.z<=20.0)||!(b.optical.w>=0.0&&b.optical.w<=1e6)||!all(b.cie.xyz>=vec3<f32>(0.0))||!all(b.cie.xyz<=vec3<f32>(2.0))||!(b.cie.w>=360.0&&b.cie.w<=830.0){return;}
 let x=pixel%camera.image.x;let y=pixel/camera.image.x;
 let px=f32(x)+0.5-0.5*f32(camera.image.x);
 let py=0.5*f32(camera.image.y)-(f32(y)+0.5);
 // Equivalent half-viewport coordinates keep the camera vector near
 // unit magnitude and use fused multiply-add for off-axis directions.
 let pixel_to_camera=2.0*camera.clip.x/f32(camera.image.y);
 let d=stable_normalize(fma(vec3<f32>(px*pixel_to_camera),camera.right.xyz,
   fma(vec3<f32>(py*pixel_to_camera),camera.up.xyz,camera.forward.xyz)));
 let cosine=stable_dot(d,camera.forward.xyz);
 let first=nearest(camera.eye.xyz,d,camera.clip.y/cosine,camera.clip.z/cosine,NONE,NONE);
 var out=SceneResult(vec4<f32>(0.0,select(first.t*cosine,0.0,first.owner==NONE),0.0,1.0),vec4<f32>(vec3<f32>(0.0),select(f32(first.owner+1u),0.0,first.owner==NONE)));
 if first.owner==NONE{spectral_pixels[index]=out;return;}
 let seed=mixed_bits(x^mixed_bits(y^mixed_bits(0u)));
 var stack:array<SceneRay,64>;
 var count=1u;var radiance=0.0;
 stack[0]=beam(camera.eye.xyz,d,1.0,1.0,13u,NONE,NONE,NONE,0u);
 var steps=0u;
 loop{
  if count==0u{break;}
  if steps>=4096u{out.data.w=0.0;spectral_pixels[index]=out;return;}
  steps++;
  count--;let ray=stack[count];
  let is_primary=ray.previous==NONE;
  let minimum=select(0.0,camera.clip.y/cosine,is_primary);
  let maximum=select(INF,camera.clip.z/cosine,is_primary);
  let hit=nearest(ray.o,ray.d,minimum,maximum,ray.previous,ray.inside);
  if hit.owner==NONE{
   if ray.inside!=NONE{out.data.w=0.0;spectral_pixels[index]=out;return;}
   continue;
  }
  let object=scene_objects[hit.owner];
  if ray.inside!=NONE&&hit.owner!=ray.inside{out.data.w=0.0;spectral_pixels[index]=out;return;}
  let entering=stable_dot(ray.d,hit.normal)<0.0;
  let normal=select(-hit.normal,hit.normal,entering);
  let law=object.half_law.w;
  var point=ray.o+ray.d*hit.t;
  if object.position_shape.w==1.0 {
    // Surface coordinates reconstructed from known analytic normal;
    // preserve exact boundary identity rather than an accumulated radial
    // world-origin error. For ellipsoids recover unit surface normal.
    let radial=stable_normalize(inv_rotate(object.rotation,hit.normal)*object.half_law.xyz);
    point=object.position_shape.xyz+rotate_q(object.rotation,radial*object.half_law.xyz);
  }
  var throughput=ray.contribution;
  if ray.inside!=NONE{
   throughput*=exp(-scene_objects[ray.inside].material.z*hit.t);
  }
  if law==0.0{continue;}
  if law==1.0{
    // Only the immediate hit from a finite-source-integrated rough bounce
    // is excluded. A later source after another interface remains valid.
    if camera.eye.w>0.0&&ray.previous!=NONE&&object.position_shape.w==3.0 {
      if scene_objects[ray.previous].half_law.w==4.0{continue;}
    }
    radiance+=throughput*object.material.x*b.optical.w;continue;
  }
  if law==5.0{radiance+=throughput*area_light(b,point,normal,ray.d,hit.owner,object.material.x,0.0,false);continue;}
  if law==2.0{
   if entering!=(ray.inside==NONE){out.data.w=0.0;spectral_pixels[index]=out;return;}
   let n_from=select(b.optical.x,1.0,entering);
   let n_to=select(1.0,b.optical.x,entering);
   let crossing=scene_dielectric(Sample(vec4<f32>(n_from,n_to,0.0,0.0),vec4<f32>(0.0),vec4<f32>(0.0,0.0,0.0,b.cie.w),vec4<f32>(ray.d,0.0),vec4<f32>(normal,0.0),vec4<f32>(0.0)));
   let r=crossing.power.x;let t=crossing.optical.w;
   if crossing.reflected.w==0.0{out.data.w=0.0;spectral_pixels[index]=out;return;}
   if is_primary && crossing.transmitted.w==1.0{
    let next=nearest(point,crossing.transmitted.xyz,0.0,INF,hit.owner,hit.owner);
    if next.owner!=hit.owner||stable_dot(crossing.transmitted.xyz,next.normal)<=0.0||next.t<=camera.clip.w{out.data.w=0.0;spectral_pixels[index]=out;return;}
    out.data.z=next.t;
   }
   if ray.remaining==0u{continue;}
   if crossing.transmitted.w==1.0&&ray.cutoff_weight*t>=1e-5{
    if count>=64u{out.data.w=0.0;spectral_pixels[index]=out;return;}
    stack[count]=beam(point,crossing.transmitted.xyz,throughput*t,ray.cutoff_weight*t,ray.remaining-1u,select(NONE,hit.owner,entering),hit.owner,ray.point,ray.faces);count++;
   }
   if r>0.0&&ray.cutoff_weight*r>=1e-5{
    if count>=64u{out.data.w=0.0;spectral_pixels[index]=out;return;}
    stack[count]=beam(point,crossing.reflected.xyz,throughput*r,ray.cutoff_weight*r,ray.remaining-1u,ray.inside,hit.owner,ray.point,ray.faces);count++;
   }
  }else{
   let rough=law==4.0;
   let alpha=object.material.y*object.material.y;
   // Direct source integral belongs to the current hit even if no
   // recursive reflection budget remains (same native radiance law).
   if rough&&camera.eye.w>0.0{radiance+=throughput*area_light(b,point,normal,ray.d,hit.owner,0.0,alpha,true);}
   if ray.remaining<=1u{continue;}
   let first_point=select(0u,ray.point,ray.point!=NONE&&rough);
   let many=select(1u,camera.image.z,rough&&ray.point==NONE);
   for(var k=0u;k<many;k++){
    let own_point=first_point+k;
    var facet=normal;var next_point=ray.point;var faces=ray.faces;
    if rough{facet=visible_facet(normal,-ray.d,alpha,sample_facet(seed,own_point,faces));next_point=own_point;faces++;}
    let dir=stable_normalize(fma(vec3<f32>(-2.0*stable_dot(ray.d,facet)),facet,ray.d));
    let outgoing=stable_dot(normal,dir);
    if outgoing<=0.0{continue;}
    let ci=clamp(-stable_dot(ray.d,facet),0.0,1.0);
    let rsrp=conductor(1.0,b.optical.y,b.optical.z,ci);
    let power=0.5*(rsrp.x+rsrp.y)*select(1.0,smith_outgoing(outgoing,alpha),rough);
    if !(power>=0.0&&power<=1.000002){out.data.w=0.0;spectral_pixels[index]=out;return;}
    if ray.cutoff_weight*power<1e-5{continue;}
    if count>=64u{out.data.w=0.0;spectral_pixels[index]=out;return;}
    stack[count]=beam(point,dir,throughput*power/f32(many),ray.cutoff_weight*power,ray.remaining-2u,NONE,hit.owner,next_point,faces);count++;
   }
  }
 }
 if !(radiance>=0.0&&radiance<=1e6){out.data.w=0.0;spectral_pixels[index]=out;return;}
 out.data.x=radiance;
 out.xyz=vec4<f32>(b.cie.xyz*radiance,out.xyz.w);
 spectral_pixels[index]=out;
}
@compute @workgroup_size(32)
fn spectral_scene_xyz(@builtin(global_invocation_id) id:vec3<u32>){
 let p=id.x;
 if p>=arrayLength(&scene_pixels){return;}
 scene_pixels[p]=ScenePixel();
 if camera.image.w==0u||camera.image.w>471u{return;}
 var out:ScenePixel;
 let first=p*camera.image.w;
 if first+camera.image.w>arrayLength(&spectral_pixels){return;}
 let f=spectral_pixels[first];
 out.identity=vec4<f32>(f.xyz.w,f.data.y,f.data.z,f.data.z);
 for(var k=first;k<first+camera.image.w;k++){
  let s=spectral_pixels[k];
  if s.data.w!=1.0||s.xyz.w!=out.identity.x||abs(s.data.y-out.identity.y)>1e-4{scene_pixels[p]=ScenePixel();return;}
  out.xyz+=vec4<f32>(s.xyz.xyz,0.0);
  out.identity.z=min(out.identity.z,s.data.z);
  out.identity.w=max(out.identity.w,s.data.z);
 }
 out.xyz.w=1.0;
 scene_pixels[p]=out;
}
