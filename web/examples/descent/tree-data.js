// The trees that crates/flora has grown (its `pack` example writes
// materials/trees.bin): eighteen of them, six of each family, from a
// sapling to a tree of the open wood. What stands in the world are
// these, turned and scaled a little.
export const sprayBytes=26,pointBytes=16,under=1/32;
const thick=.8;
// In metres: the longest that a stretch of a twig can be, and the
// furthest that a vertex can be from its foot.
export const reach=.6,long=1.5;

export function readTrees(buffer){
  const head=new DataView(buffer);
  if(head.getUint32(0,false)!==0x4e414454)throw Error('Not a stand of trees');
  const trees=[];
  let at=8+24*head.getUint32(4,true);
  for(let k=8,end=at;k<end;k+=24){
    const [sprays,points,axes]=[12,16,20].map(o=>head.getUint32(k+o,true));
    const tree={family:head.getUint32(k,true),height:head.getFloat32(k+4,true),size:head.getFloat32(k+8,true),sprays,points,axes};
    tree.spray=new Uint8Array(buffer,at,sprays*sprayBytes);at+=sprays*sprayBytes;
    tree.point=new Uint8Array(buffer,at,points*pointBytes);at+=points*pointBytes;
    // Which axis bears each, and how many of the points it has.
    tree.runs=new Uint16Array(buffer,at,2*axes);at+=4*axes;
    trees.push(tree);
  }
  return trees;
}

// Places in metres, x and z from the middle and y from the ground: of
// each point with its radius, and of each spray, with its way along the
// twig, how far from its end it is, and its axis.
export function places(tree){
  const point=new Float32Array(4*tree.points),spray=new Float32Array(8*tree.sprays);
  const v=new DataView(tree.point.buffer,tree.point.byteOffset,tree.point.byteLength);
  const s=new DataView(tree.spray.buffer,tree.spray.byteOffset,tree.spray.byteLength);
  const place=(v,o,out,at)=>{
    for(let a=0;a<3;a++)out[at+a]=(v.getUint16(o+2*a,true)/65535-(a===1?under:.5))*tree.size;
  };
  for(let i=0;i<tree.points;i++){
    place(v,i*pointBytes,point,4*i);
    point[4*i+3]=v.getUint16(i*pointBytes+6,true)/65535*thick;
  }
  for(let i=0;i<tree.sprays;i++){
    const o=i*sprayBytes,x=s.getInt8(o+8),y=s.getInt8(o+9),z=s.getInt8(o+10);
    const l=s.getUint8(o+11)/255*reach/Math.max(1,Math.hypot(x,y,z));
    place(s,o,spray,8*i);
    spray.set([l*x,l*y,l*z,s.getUint8(o+6)/255*reach,s.getUint16(o+24,true)],8*i+3);
  }
  return {point,spray};
}
