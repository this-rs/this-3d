// The triangles of a mesh by place, for asking what lies near something small:
// a grid over x and z, about one triangle to a cell, built once.
export function indexMesh(vertices,triangles){
  const count=triangles.length/3, corner=(t,k)=>triangles[t*3+k]*3;
  const low=[Infinity,Infinity], high=[-Infinity,-Infinity], span=t=>{
    const xs=[0,1,2].map(k=>vertices[corner(t,k)]), zs=[0,1,2].map(k=>vertices[corner(t,k)+2]);
    return [Math.min(...xs),Math.max(...xs),Math.min(...zs),Math.max(...zs)];
  };
  for(let i=0;i<vertices.length;i+=3)for(const [axis,k] of [[0,0],[1,2]]){
    low[axis]=Math.min(low[axis],vertices[i+k]);high[axis]=Math.max(high[axis],vertices[i+k]);
  }
  const side=[0,1].map(axis=>Math.max(high[axis]-low[axis],1e-6)), cell=Math.sqrt(side[0]*side[1]/count);
  const cells=side.map(length=>Math.max(1,Math.min(1024,Math.ceil(length/cell)))), size=side.map((length,axis)=>length/cells[axis]);
  const at=(value,axis)=>Math.max(0,Math.min(cells[axis]-1,Math.floor((value-low[axis])/size[axis])));
  const each=(x0,x1,z0,z1,visit)=>{for(let i=at(x0,0);i<=at(x1,0);i++)for(let j=at(z0,1);j<=at(z1,1);j++)visit(i*cells[1]+j);};
  const starts=new Uint32Array(cells[0]*cells[1]+1);
  for(let t=0;t<count;t++)each(...span(t),index=>{starts[index+1]++;});
  for(let i=1;i<starts.length;i++)starts[i]+=starts[i-1];
  const ids=new Uint32Array(starts.at(-1)), next=starts.slice(0,-1), seen=new Uint32Array(count);
  for(let t=0;t<count;t++)each(...span(t),index=>{ids[next[index]++]=t;});
  let query=0;
  return {
    /** Calls `visit(a, b, c)` once for every triangle whose bounds meet the box. */
    near(from,to,visit){
      query++;
      if(from[0]>high[0]||to[0]<low[0]||from[2]>high[1]||to[2]<low[1])return;
      each(from[0],to[0],from[2],to[2],index=>{
        for(let i=starts[index];i<starts[index+1];i++){
          const t=ids[i];
          if(seen[t]===query)continue;
          seen[t]=query;
          const corners=[0,1,2].map(k=>{const v=corner(t,k);return [vertices[v],vertices[v+1],vertices[v+2]];});
          let apart=false;
          for(let axis=0;axis<3&&!apart;axis++)apart=Math.min(corners[0][axis],corners[1][axis],corners[2][axis])>to[axis]||Math.max(corners[0][axis],corners[1][axis],corners[2][axis])<from[axis];
          if(!apart)visit(...corners);
        }
      });
    },
  };
}
