// Test-only shared native optics BVH traversal. Consumes the actual
// GpuScene::with_assets raMeshes layout (two rows/node, nine/triangle),
// never a brute-force proxy or reconstructed geometry. Host admission
// supplies the exact per-root acyclic node/triangle counts and optional
// low residuals from the same native source rows.
@group(0) @binding(13) var<storage, read> mesh_rows:array<vec4<f32>>;
@group(0) @binding(14) var<storage, read> mesh_low_rows:array<vec4<f32>>;
struct MeshBound{root:u32,nodes:u32,triangles:u32,max_depth:u32}
struct MeshHit{
  t:DS,owner_piece:u32,status:u32, // 0 incomplete/refused, 1 hit, 2 complete miss
  outward:DV,shading:DV,
  shares:vec3<f32>,visits:u32,triangle_visits:u32,
}
fn native_row3(row:u32)->DV{return DV(mesh_rows[row].xyz,mesh_low_rows[row].xyz);}
fn exact_index(v:f32)->bool{return v>=0.0&&v<=16777215.0&&v==floor(v);}
fn mesh_boxed(a:DV,b:DV,o:DV,d:DV,inverse:DV,min_t:DS,max_t:DS)->bool{
  var lo=min_t;var hi=max_t;
  for(var k=0u;k<3u;k++){
    let axis=dv_get(d,k);let point=dv_get(o,k);
    let mn=dv_get(a,k);let mx=dv_get(b,k);
    if axis.x==0.0&&axis.y==0.0{
      if ds_lt(point,mn)||ds_lt(mx,point){return false;}
    }else{
      let inv=dv_get(inverse,k);
      let first=ds_mul(ds_sub(mn,point),inv);
      let second=ds_mul(ds_sub(mx,point),inv);
      lo=ds_max(lo,ds_min(first,second));hi=ds_min(hi,ds_max(first,second));
      if ds_lt(hi,lo){return false;}
    }
  }return true;
}
struct MeshTriangle{t:DS,shares:DV,accepted:bool}
struct MeshProjection{kx:u32,ky:u32,kz:u32,sx:DS,sy:DS,sz:DS,inverse:DV}
fn mesh_projection(d:DV)->MeshProjection{
  let mag=abs(dv_value(d));var kz=2u;
  if mag.x>=mag.y&&mag.x>=mag.z{kz=0u;}else if mag.y>=mag.z{kz=1u;}
  let dz=dv_get(d,kz);
  var kx=(kz+1u)%3u;var ky=(kz+2u)%3u;
  if ds_lt(dz,ds(0.0)){kx=(kz+2u)%3u;ky=(kz+1u)%3u;}
  var inverse=dv(vec3<f32>(0.0));
  for(var k=0u;k<3u;k++){
    let axis=dv_get(d,k);
    if axis.x!=0.0||axis.y!=0.0{let inv=ds_div(ds(1.0),axis);inverse.h[k]=inv.x;inverse.l[k]=inv.y;}
  }
  return MeshProjection(kx,ky,kz,ds_div(dv_get(d,kx),dz),ds_div(dv_get(d,ky),dz),dv_get(inverse,kz),inverse);
}
fn mesh_watertight(piece:u32,origin:DV,proj:MeshProjection,min_t:DS,max_t:DS,cull:bool)->MeshTriangle{
  let none=MeshTriangle(max_t,dv(vec3<f32>(0.0)),false);
  let kx=proj.kx;let ky=proj.ky;let kz=proj.kz;let sx=proj.sx;let sy=proj.sy;let sz=proj.sz;
  // Same shear/projection and exact edge sign rule as native Mesh::hit.
  // No RA_SEAM expansion: shared edges use opposite edge functions.
  let a=dv_sub(native_row3(piece),origin);
  let b=dv_sub(native_row3(piece+1u),origin);
  let c=dv_sub(native_row3(piece+2u),origin);
  let ax=ds_sub(dv_get(a,kx),ds_mul(sx,dv_get(a,kz)));
  let ay=ds_sub(dv_get(a,ky),ds_mul(sy,dv_get(a,kz)));
  let bx=ds_sub(dv_get(b,kx),ds_mul(sx,dv_get(b,kz)));
  let by=ds_sub(dv_get(b,ky),ds_mul(sy,dv_get(b,kz)));
  let cx=ds_sub(dv_get(c,kx),ds_mul(sx,dv_get(c,kz)));
  let cy=ds_sub(dv_get(c,ky),ds_mul(sy,dv_get(c,kz)));
  let u=ds_sub(ds_mul(cx,by),ds_mul(cy,bx));
  let v=ds_sub(ds_mul(ax,cy),ds_mul(ay,cx));
  let w=ds_sub(ds_mul(bx,ay),ds_mul(by,ax));
  let zero=ds(0.0);
  let negative=ds_lt(u,zero)||ds_lt(v,zero)||ds_lt(w,zero);
  if negative&&(cull||ds_lt(zero,u)||ds_lt(zero,v)||ds_lt(zero,w)){return none;}
  let det=ds_add(ds_add(u,v),w);
  if det.x==0.0&&det.y==0.0{return none;}
  let t=ds_div(ds_add(ds_add(ds_mul(u,ds_mul(sz,dv_get(a,kz))),ds_mul(v,ds_mul(sz,dv_get(b,kz)))),ds_mul(w,ds_mul(sz,dv_get(c,kz)))),det);
  if ds_lt(t,min_t)||!ds_lt(t,max_t){return none;}
  return MeshTriangle(t,dv_make(ds_div(u,det),ds_div(v,det),ds_div(w,det)),true);
}
fn native_mesh_query_mode(bound:MeshBound,origin:DV,dir:DV,min_t:DS,max_t:DS,cull:bool,skip_piece:u32,any_hit:bool)->MeshHit{
  var out=MeshHit(max_t,NONE,0u,dv(vec3<f32>(0.0)),dv(vec3<f32>(0.0)),vec3<f32>(0.0),0u,0u);
  let rows=arrayLength(&mesh_rows);
  if rows!=arrayLength(&mesh_low_rows)||rows<2u||bound.root>=rows-1u||bound.nodes==0u||bound.triangles==0u||bound.max_depth==0u||bound.max_depth>30u||!dv_valid(origin)||!dv_valid(dir)||!ds_lt(min_t,max_t){return out;}
  if all(dir.h==vec3<f32>(0.0))&&all(dir.l==vec3<f32>(0.0)){return out;}
  let projection=mesh_projection(dir);
  var stack:array<u32,32>;var height=1u;stack[0]=bound.root;
  var best_shares=dv(vec3<f32>(0.0));
  loop{
    if height==0u{break;}
    // A native tree certificate gives the exact maximum number of nodes.
    // Remaining work at that boundary is a refusal, never a partial hit.
    if out.visits>=bound.nodes{out.status=0u;return out;}
    out.visits++;height--;let at=stack[height];
    if at>=rows-1u{out.status=0u;return out;}
    let a=mesh_rows[at];let b=mesh_rows[at+1u];
    let alo=native_row3(at);let bhi=native_row3(at+1u);
    if !dv_valid(alo)||!dv_valid(bhi)||!exact_index(a.w)||!all(abs(bhi.h)<=vec3<f32>(INF))||any(alo.h>bhi.h){out.status=0u;return out;}
    if !mesh_boxed(alo,bhi,origin,dir,projection.inverse,min_t,out.t){continue;}
    let link=u32(a.w);
    if b.w<=0.0{
      let axis=-b.w;
      if !exact_index(axis)||axis>2.0||link>=rows-3u||height+2u>32u{out.status=0u;return out;}
      // Preserve exact native packed child visitation order.
      let back=ds_lt(dv_get(dir,u32(axis)),ds(0.0));
      stack[height]=select(link+2u,link,back);
      stack[height+1u]=select(link,link+2u,back);
      height+=2u;
    }else{
      if !exact_index(b.w)||b.w==0.0{out.status=0u;return out;}
      let many=u32(b.w);
      if link>=rows||many>(rows-link)/9u||many>bound.triangles-out.triangle_visits{out.status=0u;return out;}
      out.triangle_visits+=many;
      for(var i=0u;i<many;i++){
        let piece=link+i*9u;
        if piece==skip_piece{continue;}
        let hit=mesh_watertight(piece,origin,projection,min_t,out.t,cull);
        if hit.accepted{
          out.t=hit.t;out.owner_piece=piece;best_shares=hit.shares;
          // Existence witness only: a real accepted triangle proves the
          // sample blocked. Full normals/nearest owner are not requested.
          if any_hit{out.status=1u;return out;}
        }
      }
    }
  }
  if out.owner_piece==NONE{out.status=2u;return out;}
  let piece=out.owner_piece;
  let p=native_row3(piece);let e=dv_sub(native_row3(piece+1u),p);let f=dv_sub(native_row3(piece+2u),p);
  out.outward=dv_norm(dv_cross(e,f));
  let n=dv_add(dv_add(dv_scale(native_row3(piece+3u),dv_get(best_shares,0u)),dv_scale(native_row3(piece+4u),dv_get(best_shares,1u))),dv_scale(native_row3(piece+5u),dv_get(best_shares,2u)));
  let leans=dv_dot(n,out.outward);
  if leans.x==0.0&&leans.y==0.0{out.shading=out.outward;}
  else if ds_lt(leans,ds(0.0)){out.shading=dv_norm(dv_neg(n));}
  else{out.shading=dv_norm(n);}
  if !dv_valid(out.outward)||!dv_valid(out.shading){out.status=0u;return out;}
  out.shares=dv_value(best_shares);out.status=1u;return out;
}
fn native_mesh_query(bound:MeshBound,origin:DV,dir:DV,min_t:DS,max_t:DS,cull:bool,skip_piece:u32)->MeshHit{
  return native_mesh_query_mode(bound,origin,dir,min_t,max_t,cull,skip_piece,false);
}
// Sparse readback witness, consuming actual packed native mesh unit rays.
struct MeshQuery{
  origin:DV,direction:DV,
  min_t:DS,max_t:DS,
  bound:MeshBound,
  cull:u32,skip_piece:u32,
}
@group(0) @binding(15) var<storage, read> mesh_queries:array<MeshQuery>;
@group(0) @binding(16) var<storage, read_write> mesh_answers:array<MeshHit>;
@compute @workgroup_size(32)
fn native_mesh_query_witness(@builtin(global_invocation_id) id:vec3<u32>){
  let i=id.x;if i>=arrayLength(&mesh_queries)||i>=arrayLength(&mesh_answers){return;}
  let q=mesh_queries[i];mesh_answers[i]=native_mesh_query(q.bound,q.origin,q.direction,q.min_t,q.max_t,q.cull!=0u,q.skip_piece);
}
