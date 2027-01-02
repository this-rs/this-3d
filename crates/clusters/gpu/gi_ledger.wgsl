// GI V2 tile ledger ABI, independent pure WGSL primitive. No active renderer buffers.
const GI_VERSION: u32 = 2u;
const GI_LIMIT: u32 = 16777216u; // every admitted count exactly representable in f32
const GI_OK: u32 = 0u;
const GI_FORMAT: u32 = 1u;
const GI_EPOCH: u32 = 2u;
const GI_CAP: u32 = 3u;
const GI_VALUE: u32 = 4u;
const GI_PENDING: u32 = 5u;
const GI_STALE: u32 = 6u;
const GI_ORDER: u32 = 7u;
const GI_MAX: f32 = 3.402823e38;
struct GiLedger {
 d_light_n: vec4<u32>,
 d_lean_epoch: vec4<u32>,
 i_light_m: vec4<u32>,
 i_lean_version: vec4<u32>,
}
struct GiResult { record: GiLedger, code: u32 }
struct GiEstimate { direct: vec3<f32>, indirect: vec3<f32>, d_lean: vec3<f32>, i_lean: vec3<f32>, n: u32, m: u32, complete: bool }
fn gi_make(epoch:u32)->GiLedger{
 return GiLedger(vec4<u32>(0u),vec4<u32>(0u,0u,0u,epoch),vec4<u32>(0u),vec4<u32>(0u,0u,0u,GI_VERSION));
}
fn gi_valid(x:vec3<f32>,positive:bool)->bool{
 return all(abs(x)<=vec3<f32>(GI_MAX)) && (!positive || all(x>=vec3<f32>(0.0)));
}
fn gi_check(r:GiLedger,epoch:u32)->u32{
 let n=r.d_light_n.w; let m=r.i_light_m.w;
 if (r.i_lean_version.w!=GI_VERSION || m>n || n-m>1u || n>GI_LIMIT) {return GI_FORMAT;}
 if (r.d_lean_epoch.w!=epoch) {return GI_EPOCH;}
 if (!gi_valid(bitcast<vec3<f32>>(r.d_light_n.xyz),true) ||
     !gi_valid(bitcast<vec3<f32>>(r.i_light_m.xyz),true) ||
     !gi_valid(bitcast<vec3<f32>>(r.d_lean_epoch.xyz),false) ||
     !gi_valid(bitcast<vec3<f32>>(r.i_lean_version.xyz),false)) {return GI_FORMAT;}
 if ((n==0u && (any(r.d_light_n.xyz!=vec3<u32>(0u))||any(r.d_lean_epoch.xyz!=vec3<u32>(0u)))) ||
     (m==0u && (any(r.i_light_m.xyz!=vec3<u32>(0u))||any(r.i_lean_version.xyz!=vec3<u32>(0u))))) {return GI_FORMAT;}
 return GI_OK;
}
fn gi_begin(r:GiLedger,epoch:u32,seq:u32,light:vec3<f32>,lean:vec3<f32>)->GiResult{
 let check=gi_check(r,epoch);
 if(check!=GI_OK){return GiResult(r,check);}
 let n=r.d_light_n.w;let m=r.i_light_m.w;
 if(seq<n){return GiResult(r,GI_STALE);}
 if(seq!=n){return GiResult(r,GI_ORDER);}
 if(n!=m){return GiResult(r,GI_PENDING);}
 if(n==GI_LIMIT){return GiResult(r,GI_CAP);}
 if(!gi_valid(light,true)||!gi_valid(lean,false)){return GiResult(r,GI_VALUE);}
 let dl=bitcast<vec3<f32>>(r.d_light_n.xyz)+light;
 let dm=bitcast<vec3<f32>>(r.d_lean_epoch.xyz)+lean;
 if(!gi_valid(dl,true)||!gi_valid(dm,false)){return GiResult(r,GI_VALUE);}
 var s=r;
 s.d_light_n=vec4<u32>(bitcast<vec3<u32>>(dl),n+1u);
 s.d_lean_epoch=vec4<u32>(bitcast<vec3<u32>>(dm),epoch);
 return GiResult(s,GI_OK);
}
fn gi_finish(r:GiLedger,epoch:u32,seq:u32,light:vec3<f32>,lean:vec3<f32>)->GiResult{
 let check=gi_check(r,epoch);
 if(check!=GI_OK){return GiResult(r,check);}
 let n=r.d_light_n.w;let m=r.i_light_m.w;
 if(seq<m){return GiResult(r,GI_STALE);}
 if(seq!=m || m==n){return GiResult(r,GI_ORDER);}
 if(!gi_valid(light,true)||!gi_valid(lean,false)){return GiResult(r,GI_VALUE);}
 let il=bitcast<vec3<f32>>(r.i_light_m.xyz)+light;
 let im=bitcast<vec3<f32>>(r.i_lean_version.xyz)+lean;
 if(!gi_valid(il,true)||!gi_valid(im,false)){return GiResult(r,GI_VALUE);}
 var s=r;
 s.i_light_m=vec4<u32>(bitcast<vec3<u32>>(il),m+1u);
 s.i_lean_version=vec4<u32>(bitcast<vec3<u32>>(im),GI_VERSION);
 return GiResult(s,GI_OK);
}
fn gi_estimate(r:GiLedger)->GiEstimate{
 let n=r.d_light_n.w;let m=r.i_light_m.w;
 let d=f32(max(1u,n));
 let ready=n!=0u && m==n && gi_check(r,r.d_lean_epoch.w)==GI_OK;
 // Indirect field is only the accrued partial sum divided by all admitted N.
 // It is not a radiance estimate until complete=true; caller must not render it otherwise.
 return GiEstimate(bitcast<vec3<f32>>(r.d_light_n.xyz)/d,
  bitcast<vec3<f32>>(r.i_light_m.xyz)/d,
  bitcast<vec3<f32>>(r.d_lean_epoch.xyz)/d,
  bitcast<vec3<f32>>(r.i_lean_version.xyz)/d,
  n,m,ready);
}
