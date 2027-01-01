// No alias: these are separate passes. The seed pass reads visibility; the finish
// pass writes visibility, never depth. The winners store existing local slots.
@group(1) @binding(0) var original:texture_2d<u32>;
@group(1) @binding(1) var<storage,read_write> winners:array<atomic<u32>>;
@group(1) @binding(2) var output:texture_storage_2d<r32uint,write>;
@compute @workgroup_size(8,8) fn seed_visibility(@builtin(global_invocation_id) id:vec3<u32>){
 if(any(id.xy>=view.size)){return;}
 atomicStore(&winners[id.y*view.size.x+id.x],textureLoad(original,vec2<i32>(id.xy),0).x);
}
@compute @workgroup_size(8,8) fn finish_visibility(@builtin(global_invocation_id) id:vec3<u32>){
 if(any(id.xy>=view.size)){return;}
 textureStore(output,vec2<i32>(id.xy),vec4<u32>(atomicLoad(&winners[id.y*view.size.x+id.x]),0u,0u,0u));
}
