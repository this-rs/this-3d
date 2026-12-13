import {copyChunk,openTerrain,side} from './buffers.mjs';

export function collisionMesh(chunks){
  const vertices=new Float32Array(chunks.reduce((sum,c)=>sum+c[0].length,0));
  const triangles=new Uint32Array(chunks.reduce((sum,c)=>sum+c[3].length,0));
  let vertex=0,triangle=0;
  for(const [positions,,,indices] of chunks){
    vertices.set(positions,vertex);
    for(const index of indices)triangles[triangle++]=index+vertex/3;
    vertex+=positions.length;
  }
  return {vertices,triangles};
}

export async function readSeam(phase=0){
  const terrain=await openTerrain();
  if(terrain.terrain_apply(phase)!==0)throw new Error('Terrain fixture admission failed');
  const chunks=[];
  for(let i=0;i<terrain.terrain_count();i++){
    const [x,z]=[terrain.terrain_coord(i,0),terrain.terrain_coord(i,1)];
    if(z===0&&(x===0||x===1))chunks[x]=copyChunk(terrain,i,x,z);
  }
  if(chunks.length!==2||!chunks[0]||!chunks[1])throw new Error('Expected both sides of the seam');
  const bytes=chunks.flat().reduce((sum,array)=>sum+array.byteLength,0);
  if(terrain.terrain_apply(4)!==0||terrain.terrain_resident_bytes()!==0)throw new Error('Terrain fixture did not release its source');

  const [left,right]=chunks;
  for(let i=0;i<side;i++)for(const [channel,components] of [[0,3],[1,3],[2,2]]){
    const l=new Uint32Array(left[channel].buffer),r=new Uint32Array(right[channel].buffer);
    for(let n=0;n<components;n++)if(l[(i*side+side-1)*components+n]!==r[i*side*components+n])
      throw new Error('Rust seam differs before collision assembly');
  }
  return {chunks,bytes,sourceReleased:terrain.terrain_resident_bytes()};
}
