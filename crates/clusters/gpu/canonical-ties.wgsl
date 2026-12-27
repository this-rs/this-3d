// Included with common, borne and draw. Re-use the exact corner vertex entry.
// The depth attachment is read-only and compared Equal; the fragment independently
// reads its f32 depth because storage side effects must not depend on early-Z.
@group(1) @binding(2) var tie_depth:texture_depth_2d;
@group(1) @binding(3) var<storage,read_write> tie_winners:array<atomic<u32>>;
@group(1) @binding(4) var<storage,read_write> tie_report:array<atomic<u32>>;
fn canonical_less(a:u32,b:u32)->bool{
 let x=drawn[a>>7u];let y=drawn[b>>7u];
 return x.thing<y.thing||(x.thing==y.thing&&(x.cluster<y.cluster||(x.cluster==y.cluster&&(a&127u)<(b&127u))));
}
@fragment fn canonical_tie(it:Corner){
 let pixel=vec2<u32>(it.at.xy);let depth=textureLoad(tie_depth,vec2<i32>(pixel),0);
 if(depth==0.0||bitcast<u32>(depth)!=bitcast<u32>(it.at.z)){return;}
 let i=pixel.y*view.size.x+pixel.x;
 var prev=atomicLoad(&tie_winners[i]);
 for(var tries=0u;tries<4096u;tries++){
  if(prev==0xffffffffu){atomicOr(&tie_report[0],1u);return;}
  if(!canonical_less(it.who,prev)){return;}
  let r=atomicCompareExchangeWeak(&tie_winners[i],prev,it.who);
  if(r.exchanged){return;}prev=r.old_value;
 }
 atomicOr(&tie_report[0],2u);
}
