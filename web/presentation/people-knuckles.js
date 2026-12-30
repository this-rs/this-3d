import {Box3,BufferAttribute,Ray,Triangle,Vector3} from 'three';
import {skinThickness} from './people-thickness.js';

// Cone measurements in the actor's own bind mesh. Compact the fingers
// and one surrounding triangle ring before constructing the ray BVH.
// A cut at the wrist fails closed, exactly as on the facial chart.
function thickness(g,chart){
  const {position,normal}=g.attributes;
  const remap=new Map(),index=[];
  const id=i=>g.index?g.index.getX(i):i;
  for(let i=0;i+2<(g.index?.count??position.count);i+=3){
    const a=id(i),b=id(i+1),c=id(i+2);
    if(!(chart.getX(a)||chart.getX(b)||chart.getX(c)))continue;
    for(const j of [a,b,c]){
      if(!remap.has(j))remap.set(j,remap.size);
      index.push(remap.get(j));
    }
  }
  if(!index.length)return;
  function subset(src){
    const dst=new BufferAttribute(new Float32Array(3*remap.size),3);
    for(const [i,j] of remap)dst.setXYZ(j,src.getX(i),src.getY(i),src.getZ(i));
    return dst;
  }
  const path=skinThickness({attributes:{position:subset(position),normal:subset(normal)},
    index:new BufferAttribute(new Uint32Array(index),1)},{Box3,Ray,Triangle,Vector3});
  for(const [i,j] of remap)if(chart.getX(i))chart.setW(i,Math.max(1.5,path[j*4+3]));
}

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
  const result=new BufferAttribute(new Float32Array(4*position.count),4);
  const pads=new BufferAttribute(new Float32Array(2*position.count),2);
  for(const c of charts)if(c?.k===3){
    c.cross=new Vector3(c.thumb?0:c.sign,0,c.thumb?1:0).cross(c.axis).normalize();
    // A curled finger is oblique to the hand. Its distal pole is the
    // transition between pad and nail even on the opposed thumb.
    c.dorsal=c.axis.clone().cross(c.cross);
  }
  const delta=new Vector3(),surface=new Vector3();
  for(let i=0;i<position.count;i++){
    let phase=0,weight=0,palm=0;
    result.setW(i,20);
    for(let k=0;k<4;k++){
      const c=charts[skinIndex.getComponent(i,k)],w=skinWeight.getComponent(i,k);
      if(!c||!w)continue;
      const t=delta.fromBufferAttribute(position,i).sub(c.origin).dot(c.axis)/c.length;
      // Millimetres in the distal bone frame. The support drops to
      // zero before an adjacent pad or the DIP flexion crease.
      if(c.k===3)pads.setXY(i,delta.dot(c.cross)*1000,t*c.length*1000);
      phase+=w*(c.k+t);
      const global=c.thumb?normal.getZ(i):normal.getX(i)*c.sign;
      const blend=c.k===3?Math.max(0,Math.min(1,t*3)):0;
      const local=blend?surface.fromBufferAttribute(normal,i).dot(c.dorsal):global;
      palm-=w*(global+blend*(local-global));
      weight+=w;
    }
    if(weight>0){
      const u=phase/weight;
      result.setXYZ(i,u,weight,palm/weight);
    }
  }
  thickness(g,result);
  g.setAttribute('digitPad',pads);
  g.setAttribute('digitChart',result);
}
