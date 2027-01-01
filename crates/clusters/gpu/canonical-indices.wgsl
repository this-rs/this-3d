// A compact canonical order for the already admitted first visibility draw.
// The host admits only finite dense ranks (at most 65536), from immutable per-thing
// cluster counts. Larger virtual scenes must use the exact depth-tie fallback.
// No geometry, depth, culling, triangle budget, or local Drawn slot is changed.
struct Rank { slot: atomic<u32>, mask: array<atomic<u32>,4> }
struct Admission { size:u32, things:u32, total:u32, _padding:u32 }
@group(1) @binding(0) var<storage,read> drawn:array<Drawn>;
@group(1) @binding(1) var<storage,read_write> corners:array<u32>;
@group(1) @binding(2) var<storage,read_write> ranks:array<Rank>;
@group(1) @binding(3) var<storage,read_write> offsets:array<u32>;
@group(1) @binding(4) var<storage,read> bases:array<vec2<u32>>;
@group(1) @binding(5) var<storage,read_write> drawing:array<atomic<u32>>;
@group(1) @binding(6) var<uniform> admission:Admission;
// The existing spare word of Drawing is a bitset; never count faults into an overflowing integer.
const BAD_INPUT=1u;
const DUPLICATE=2u;
const BAD_COUNT=4u;
fn refuse(bit:u32){atomicOr(&drawing[7],bit);}
@compute @workgroup_size(128) fn gather(@builtin(global_invocation_id) id:vec3<u32>){
 let many=atomicLoad(&drawing[0]);
 if(many%3u!=0u || many>arrayLength(&corners)){refuse(BAD_INPUT);return;}
 let i=id.x+8192u*id.y;if(i>=many/3u){return;}
 let at=3u*i;let first=corners[at];let slot=first>>8u;let t=first&255u;
 if(slot>=arrayLength(&drawn)||t>=128u||(corners[at+1u]>>8u)!=slot||(corners[at+2u]>>8u)!=slot){refuse(BAD_INPUT);return;}
 let it=drawn[slot];
 if(it.thing>=admission.things||it.thing>=arrayLength(&bases)||t>=triangles_of(it.how)){refuse(BAD_INPUT);return;}
 let v=corners_of(it,t);let led=it.led&255u;
 if(corners[at+1u]!=((slot<<8u)|select(128u+v.y,v.y,v.y<led))||corners[at+2u]!=((slot<<8u)|select(128u+v.z,v.z,v.z<led))){refuse(BAD_INPUT);return;}
 let base=bases[it.thing];if(it.cluster>=base.y||base.x>=admission.total||it.cluster>=admission.total-base.x){refuse(BAD_INPUT);return;}
 let rank=base.x+it.cluster;if(rank>=arrayLength(&ranks)||rank>=admission.size){refuse(BAD_INPUT);return;}
 let was=atomicMax(&ranks[rank].slot,slot+1u);
 if(was!=0u&&was!=slot+1u){refuse(DUPLICATE);}
 let bit=1u<<(t&31u);let old=atomicOr(&ranks[rank].mask[t>>5u],bit);
 if((old&bit)!=0u){refuse(DUPLICATE);}
}
var<workgroup> prefix_a:array<u32,256>;
var<workgroup> prefix_b:array<u32,256>;
fn prefix_local(l:u32){
 for(var j=1u;j<256u;j*=2u){
   prefix_b[l]=prefix_a[l]+select(0u,prefix_a[max(l,j)-j],l>=j);
   let h=l+128u;prefix_b[h]=prefix_a[h]+select(0u,prefix_a[max(h,j)-j],h>=j);
   workgroupBarrier();prefix_a[l]=prefix_b[l];prefix_a[h]=prefix_b[h];workgroupBarrier();
 }
}
fn count_of(i:u32)->u32{
 var n=0u;for(var w=0u;w<4u;w++){n+=countOneBits(atomicLoad(&ranks[i].mask[w]));}return n;
}
@compute @workgroup_size(128) fn prefix_tiles(@builtin(workgroup_id) g:vec3<u32>, @builtin(local_invocation_index) l:u32){
 let offset=g.x*256u;
 prefix_a[l]=count_of(offset+l);prefix_a[l+128u]=count_of(offset+l+128u);workgroupBarrier();prefix_local(l);
 offsets[offset+l]=prefix_a[l];offsets[offset+l+128u]=prefix_a[l+128u];
 if(l==127u){offsets[admission.size+g.x]=prefix_a[255u];}
}
@compute @workgroup_size(128) fn prefix_blocks(@builtin(local_invocation_index) l:u32){
 let n=admission.size/256u;prefix_a[l]=0u;prefix_a[l+128u]=0u;
 if(l<n){prefix_a[l]=offsets[admission.size+l];}if(l+128u<n){prefix_a[l+128u]=offsets[admission.size+l+128u];}
 workgroupBarrier();prefix_local(l);
 if(l<n){offsets[admission.size+l]=prefix_a[l];}if(l+128u<n){offsets[admission.size+l+128u]=prefix_a[l+128u];}
 if(l==0u&&prefix_a[n-1u]!=atomicLoad(&drawing[0])/3u){refuse(BAD_COUNT);}
}
@compute @workgroup_size(128) fn emit(@builtin(global_invocation_id) id:vec3<u32>){
 if(atomicLoad(&drawing[7])!=0u){return;}let i=id.x;if(i>=admission.size){return;}
 let slot1=atomicLoad(&ranks[i].slot);if(slot1==0u){return;}let slot=slot1-1u;let it=drawn[slot];
 var at=offsets[i]-count_of(i);let group=i/256u;if(group>0u){at+=offsets[admission.size+group-1u];}
 let led=it.led&255u;
 for(var w=0u;w<4u;w++){
  var mask=atomicLoad(&ranks[i].mask[w]);while(mask!=0u){
   let bit=firstTrailingBit(mask);let t=32u*w+bit;let v=corners_of(it,t);let to=3u*at;
   corners[to]=(slot<<8u)|t;
   corners[to+1u]=(slot<<8u)|select(128u+v.y,v.y,v.y<led);
   corners[to+2u]=(slot<<8u)|select(128u+v.z,v.z,v.z<led);
   at++;mask&=mask-1u;
  }
 }
}
@compute @workgroup_size(128) fn reset_ranks(@builtin(global_invocation_id) id:vec3<u32>){
 let i=id.x;if(i>=admission.size){return;}atomicStore(&ranks[i].slot,0u);
 for(var w=0u;w<4u;w++){atomicStore(&ranks[i].mask[w],0u);}
}
