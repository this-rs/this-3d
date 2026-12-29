// The same indexed vertex stream is shared by all street blocks and both
// shadow and colour passes. Values in the diffuse channel are linear.
export function streetArrays(plan,bytes){
  const {vertexCount:n,indexCount:k,groups,version,trees,collisions,grading,streets,curbHeight}=plan;
  const offset=Math.ceil(18*n/4)*4;
  if(version!==1||!Number.isSafeInteger(n)||!Number.isSafeInteger(k)||n<3||k<3||k%3||
      !(bytes instanceof Uint8Array)||bytes.byteLength!==offset+4*k||
      ![groups,trees,collisions,grading,streets].every(Array.isArray)||!grading.length||
      !Number.isFinite(curbHeight)||curbHeight<0||curbHeight>.22||
      ![...grading,...collisions].every(b=>[b.x,b.z,b.halfX,b.halfZ].every(Number.isFinite)&&b.halfX>0&&b.halfZ>0)||
      !trees.every(t=>[t.x,t.y,t.z,t.scale,t.yaw].every(Number.isFinite)&&t.scale>0)||
      !streets.length||!streets.every(s=>s.from?.length===2&&s.to?.length===2&&
        [...s.from,...s.to,s.width,s.sidewalk].every(Number.isFinite)&&s.width>0&&s.sidewalk>0&&(s.from[0]!==s.to[0]||s.from[1]!==s.to[1])))
    throw Error('Invalid world street survey');
  const {buffer,byteOffset:b}=bytes.byteOffset%4?new Uint8Array(bytes):bytes;
  const position=new Float32Array(buffer,b,3*n),index=new Uint32Array(buffer,b+offset,k);
  let end=0;
  for(const g of groups){
    if(g.start!==end||!Number.isInteger(g.count)||g.count<=0||g.count%3||
       ![g.roughness,g.metalness,g.emission].every(Number.isFinite))throw Error('Invalid street material range');
    end+=g.count;
  }
  if(end!==k||!position.every(Number.isFinite)||index.some(i=>i>=n))throw Error('Invalid street vertices');
  return {position,index,normal:new Int8Array(buffer,b+12*n,3*n),color:new Uint8Array(buffer,b+15*n,3*n)};
}
