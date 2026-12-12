export const side=17;
const capacities=[side*side*3,side*side*3,side*side*2,(side-1)**2*6];
export const openTerrain=async()=>(await WebAssembly.instantiateStreaming(fetch('/terrain.wasm'))).instance.exports;
export function chunkOffsets(terrain,index){
  return capacities.map((_,channel)=>terrain.terrain_ptr(index,channel)>>>0);
}
export function copyChunk(terrain,index,x,z,offsets=chunkOffsets(terrain,index)){
  const bytes=terrain.memory.buffer;
  const arrays=capacities.map((len,channel)=>{
    if(!offsets[channel]||terrain.terrain_items(index,channel)!==len)throw new Error('Invalid terrain array shape');
    const ArrayType=channel===3?Uint32Array:Float32Array;
    return new ArrayType(bytes,offsets[channel],len).slice(); // no borrowed memory across updates
  });
  if(arrays.some(array=>array.buffer===bytes))throw new Error('Expected independent host-owned arrays');
  const positions=arrays[0],last=(side*side-1)*3;
  if(positions[0]!==x*(side-1)||positions[2]!==z*(side-1)||
      positions[last]!==(x+1)*(side-1)||positions[last+2]!==(z+1)*(side-1))
    throw new Error('Transferred coordinates do not match chunk '+x+','+z);
  return arrays;
}
