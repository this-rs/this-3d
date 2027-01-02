
// Isolated compute canary; no active renderer dispatch.
@group(0) @binding(0) var<storage, read_write> gi_test:array<u32>;
fn gi_save(at:u32,r:GiLedger){
 for(var i=0u;i<4u;i++){gi_test[at+i]=r.d_light_n[i];gi_test[at+4u+i]=r.d_lean_epoch[i];gi_test[at+8u+i]=r.i_light_m[i];gi_test[at+12u+i]=r.i_lean_version[i];}
}
@compute @workgroup_size(1)
fn gi_ledger_canary(){
 let epoch=54u;let z=vec3<f32>(0.0);
 var r=gi_make(epoch);gi_save(32u,r);
 let a=gi_begin(r,epoch,0u,vec3<f32>(0.75,0.5,0.25),vec3<f32>(0.25,-0.5,0.0));r=a.record;gi_test[0]=a.code;
 gi_save(48u,r);gi_test[16]=u32(gi_estimate(r).complete);
 gi_test[1]=gi_begin(r,epoch,1u,z,z).code; // pending
 gi_test[2]=gi_finish(r,53u,0u,z,z).code; // epoch
 let b=gi_finish(r,epoch,0u,vec3<f32>(0.25,0.125,0.5),vec3<f32>(-0.125,0.25,0.125));r=b.record;gi_test[3]=b.code;
 gi_test[4]=gi_finish(r,epoch,0u,z,z).code; // stale
 let c=gi_begin(r,epoch,1u,vec3<f32>(0.25,0.5,0.75),vec3<f32>(0.25,0.5,0.0));r=c.record;gi_test[5]=c.code;
 let d=gi_finish(r,epoch,1u,vec3<f32>(0.75,0.875,0.5),vec3<f32>(0.125,-0.25,0.125));r=d.record;gi_test[6]=d.code;
 gi_save(64u,r);gi_test[17]=u32(gi_estimate(r).complete);
 let e=gi_estimate(r);
 for(var i=0u;i<3u;i++){gi_test[80u+i]=bitcast<u32>(e.direct[i]);gi_test[83u+i]=bitcast<u32>(e.indirect[i]);gi_test[86u+i]=bitcast<u32>(e.d_lean[i]);gi_test[89u+i]=bitcast<u32>(e.i_lean[i]);}
 var old=r;old.i_lean_version.w=1u;
 gi_test[7]=gi_begin(old,epoch,2u,z,z).code; // version
 gi_test[8]=gi_begin(r,epoch,3u,z,z).code; // skipped seq
 let bad=bitcast<f32>(gi_test[18]); // host injects nonfinite bits at runtime; final receipt clears input word
 gi_test[18]=0u;
 gi_test[9]=gi_begin(r,epoch,2u,vec3<f32>(bad),z).code; // nonfinite
 var cap=r;cap.d_light_n.w=GI_LIMIT;cap.i_light_m.w=GI_LIMIT;
 gi_test[10]=gi_begin(cap,epoch,GI_LIMIT,z,z).code;
 var broken=r;broken.i_light_m.w=0u;
 gi_test[11]=gi_finish(broken,epoch,0u,z,z).code; // invalid count
 var overflow=r;overflow.d_light_n.x=bitcast<u32>(3.0e38);
 gi_test[12]=gi_begin(overflow,epoch,2u,vec3<f32>(3.0e38),z).code;
}
