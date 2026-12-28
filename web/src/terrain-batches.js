import {Box3,BufferAttribute,DynamicDrawUsage,Vector3} from 'three';

// The worker can supply packed XYZ arrays. Keep support for arbitrary
// Three.js attributes (including interleaved or normalized data) in place.
export function bakeTerrainBatches(source,{position,anchor}) {
  if(ArrayBuffer.isView(position))position=new BufferAttribute(position,3);
  if(ArrayBuffer.isView(anchor))anchor=new BufferAttribute(anchor,3);
  const cells=[],p=new Vector3(),box=new Box3();
  for(let i=0;i<source.length;) {
    const first=i,k=source[first];
    const x=anchor.getX(k),y=anchor.getY(k),z=anchor.getZ(k);
    // Include both ends of a morph towards the object's anchor.
    box.makeEmpty().expandByPoint(p.set(x,y,z));
    do {
      for(let j=0;j<3;j++)box.expandByPoint(p.fromBufferAttribute(position,source[i++]));
    } while(i<source.length && i-first<1536 &&
      anchor.getX(source[i])===x && anchor.getY(source[i])===y && anchor.getZ(source[i])===z);
    box.expandByScalar(.001);
    cells.push(i,box.min.x,box.min.y,box.min.z,box.max.x,box.max.y,box.max.z);
  }
  return Float64Array.from(cells);
}

// Each record holds the exclusive end offset and the two corners of a
// world-space box. Indexed objects and instanced cards share this layout.
export function terrainRanges(source,stream,cells,setCount) {
  const visible=new Uint8Array(cells.length/7).fill(1),box=new Box3();
  stream.setUsage(DynamicDrawUsage);
  return frustum=>{
    let changed=false;
    for(let i=0,k=0;i<visible.length;i++,k+=7){
      let show=1;
      if(frustum){
        box.min.fromArray(cells,k+1);
        box.max.fromArray(cells,k+4);
        if(!frustum.intersectsBox(box))show=0;
      }
      if(show!==visible[i])changed=true;
      visible[i]=show;
    }
    if(!changed)return;
    // Combine contiguous runs, keeping the original winding and order.
    let offset=0;
    for(let i=0;i<visible.length;i++)if(visible[i]){
      const start=i?cells[7*(i-1)]:0;
      while(visible[i+1])i++;
      const end=cells[7*i];
      stream.array.set(source.subarray(start,end),offset);
      offset+=end-start;
    }
    setCount(offset);
    if(offset) {
      stream.clearUpdateRanges();
      stream.addUpdateRange(0,offset);
      stream.needsUpdate=true;
    }
  };
}

// Maintain one indexed draw. Pass null to restore the complete mesh.
export function terrainBatches(geometry,baked) {
  const {index,attributes}=geometry;
  const cells=baked??bakeTerrainBatches(index.array,attributes);
  return terrainRanges(index.array.slice(),index,cells,n=>geometry.setDrawRange(0,n));
}
