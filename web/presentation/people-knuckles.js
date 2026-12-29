import {BufferAttribute,Vector3} from 'three';

// A continuous coordinate per digit. Integer values are MCP, PIP and DIP
// centres (CMC/MCP/IP on the thumb). Measure from each actual skeleton,
// independent of arm span, texture packing or the current world pose.
export function bindKnuckles(mesh){
  const {geometry:g,skeleton:s}=mesh;
  const {position,normal,skinIndex,skinWeight}=g.attributes;
  if(!s||!skinIndex||!skinWeight||!normal)return;
  const points=s.boneInverses.map(m=>new Vector3().setFromMatrixPosition(m.clone().invert()));
  const charts=s.bones.map((bone,i)=>{
    const parts=/^(Left|Right)Hand(Thumb|Index|Middle|Ring|Pinky)([123])$/.exec(bone.name);
    if(!parts)return;
    const k=+parts[3],thumb=parts[2]==='Thumb';
    const axis=k===3?points[i].clone().sub(points[i-1]):points[i+1].clone().sub(points[i]);
    const length=axis.length();
    if(!(length>.004&&length<.11))return;
    return {origin:points[i],axis:axis.normalize(),length,k,thumb,sign:parts[1]==='Left'?1:-1};
  });
  const result=new BufferAttribute(new Float32Array(3*position.count),3);
  const delta=new Vector3();
  for(let i=0;i<position.count;i++){
    let phase=0,weight=0,palm=0;
    for(let k=0;k<4;k++){
      const c=charts[skinIndex.getComponent(i,k)],w=skinWeight.getComponent(i,k);
      if(!c||!w)continue;
      const t=delta.fromBufferAttribute(position,i).sub(c.origin).dot(c.axis)/c.length;
      phase+=w*(c.k+t);
      palm-=w*(c.thumb?normal.getZ(i):normal.getX(i)*c.sign);
      weight+=w;
    }
    if(weight>0){
      const u=phase/weight;
      result.setXYZ(i,u,weight*Math.max(0,Math.min(1,(3.56-u)*4)),palm/weight);
    }
  }
  g.setAttribute('digitChart',result);
}
