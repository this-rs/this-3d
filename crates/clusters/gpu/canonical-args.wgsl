@group(1) @binding(0) var<storage,read> drawing:array<u32>;
@group(1) @binding(1) var<storage,read_write> args:array<u32>;
@compute @workgroup_size(1) fn rank_args(){
 let groups=(drawing[0]/3u+127u)/128u;args[0]=select(0u,64u,groups>0u);args[1]=(groups+63u)/64u;args[2]=1u;
}
@compute @workgroup_size(1) fn tie_args(){
 args[0]=select(0u,(view.size.x+7u)/8u,drawing[0]>0u);
 args[1]=(view.size.y+7u)/8u;args[2]=1u;args[6]=1u;
}
@compute @workgroup_size(1) fn tie_args_all(){
 args[0]=(view.size.x+7u)/8u;args[1]=(view.size.y+7u)/8u;args[2]=1u;args[6]=2u;
}
