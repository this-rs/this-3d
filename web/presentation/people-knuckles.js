import {Box3,BufferAttribute,MathUtils,Ray,Triangle,Vector3} from 'three';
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

const {smoothstep}=MathUtils;
const digits=['Thumb','Index','Middle','Ring','Pinky'];

// X points to the radial side, Y runs from the wrist to the middle
// metacarpal head. The cross product changes sign between hands. All
// measurements are in bind space, so turning a palm towards the camera
// or opposing the thumb cannot move the ridges around the skin.
export function palmFrames({skeleton:s}){
  const frames=['Left','Right'].map((side,i)=>{
    const name=side+'Hand',id=s.bones.findIndex(b=>b.name===name);
    const at=i=>new Vector3().setFromMatrixPosition(s.boneInverses[i].clone().invert());
    const [index,middle,pinky]=['Index','Middle','Pinky'].map(d=>s.bones.findIndex(b=>b.name===name+d+'1'));
    if(Math.min(id,index,middle,pinky)<0)return;
    const origin=at(id),forward=at(middle).sub(origin);
    const length=forward.length();
    const radial=at(index).sub(at(pinky)).projectOnPlane(forward);
    if(length<.015||radial.lengthSq()<1e-5)return;
    radial.normalize();forward.normalize();
    const dorsal=radial.clone().cross(forward).multiplyScalar(i?-1:1);
    return {id,origin,forward,radial,length,dorsal};
  });
  // In the relaxed exported pose, the two wrists supply a neutral
  // transverse reference independent of the cup of the metacarpals.
  for(const [side,h] of frames.entries())if(h){
    const opposite=frames[1-side];
    h.neutral=opposite?h.origin.clone().sub(opposite.origin).normalize():h.dorsal;
    if(h.neutral.dot(h.dorsal)<.83)h.neutral=h.dorsal;
  }
  return frames;
}

// A flexion crease can point into the palm even on the dorsal shell.
// Constrain the normal test by where the point lies in the actual
// phalanx section. The thumb opposes the other fingers: its nail faces
// the radial side, not the back of the hand.
function mapPalm(g,charts,hands,pads,folds){
  const {position,normal,skinIndex,skinWeight}=g.attributes;
  const delta=new Vector3(),surface=new Vector3(),handAt=[];
  for(const h of hands)if(h)handAt[h.id]=h;
  for(const c of charts)if(c){
    const h=hands[c.sign>0?0:1];
    c.hand=h;
    const ref=new Vector3(c.thumb?0:c.sign,0,c.thumb?1:0);
    if(h){
      // At the outer metacarpals the tilted nail beds form a fan.
      // Match the small progressive roll of the dorsal nail survey.
      if(c.thumb)ref.copy(h.radial);
      else ref.copy(h.neutral).addScaledVector(h.radial,.049*(c.digit-2));
    }
    c.back=ref.projectOnPlane(c.axis).normalize();
    c.side=c.back.clone().cross(c.axis);
    c.left=c.bottom=Infinity;c.right=c.top=-Infinity;
  }
  for(let i=0;i<position.count;i++){
    const c=charts[skinIndex.getX(i)];
    if(!c)continue;
    delta.fromBufferAttribute(position,i).sub(c.origin);
    const x=delta.dot(c.side),z=delta.dot(c.back);
    c.left=Math.min(c.left,x);c.right=Math.max(c.right,x);
    c.bottom=Math.min(c.bottom,z);c.top=Math.max(c.top,z);
  }
  // A triangle spanning two proximal phalanges is webbing. Assign
  // both UV copies to the palm so incompatible ridge phases are never
  // interpolated through the same active triangle.
  const bridges=new Set();
  const key=i=>position.getX(i)+','+position.getY(i)+','+position.getZ(i);
  if(g.index)for(let f=0;f<g.index.count;f+=3){
    const i=g.index.getX(f),j=g.index.getX(f+1),k=g.index.getX(f+2);
    const a=charts[skinIndex.getX(i)],b=charts[skinIndex.getX(j)],c=charts[skinIndex.getX(k)];
    if(a?.k!==1||b?.k!==1||c?.k!==1||a.thumb||b.thumb||c.thumb||a===b&&b===c)continue;
    bridges.add(key(i));bridges.add(key(j));bridges.add(key(k));
  }
  for(let i=0;i<position.count;i++){
    const bone=skinIndex.getX(i),primary=charts[bone];
    const hand=handAt[bone]??primary?.hand;
    if(!primary&&!hand)continue;
    surface.fromBufferAttribute(normal,i).normalize();

    // A remote finger can influence motion at the palm through a tiny
    // skin weight. Its lateral distance is not a measurement of *this*
    // section. Only blend sections of the same anatomical digit.
    let support=0,weight=0,web=0;
    for(let k=0;primary&&k<4;k++){
      const w=skinWeight.getComponent(i,k),c=charts[skinIndex.getComponent(i,k)];
      if(!w||!c||c.thumb&&c.k===1&&hand)continue;
      if(c.digit!==primary.digit){web+=w;continue;}
      delta.fromBufferAttribute(position,i).sub(c.origin);
      const width=c.right-c.left,height=c.top-c.bottom;
      const x=width>.002?Math.abs(2*delta.dot(c.side)-c.left-c.right)/width:0;
      const depth=height>.002?(c.top+c.bottom-2*delta.dot(c.back))/height:1;
      support+=w*Math.min(-surface.dot(c.back),depth+.12,2*(1.09-x));
      weight+=w;
    }
    if(weight)support/=weight;

    // The thumb metacarpal belongs to the thenar eminence. Across a
    // finger root the palm tapers over the proximal phalanx instead
    // of receding at every change in the skeleton's weight palette.
    let base=0;
    if(hand&&(!primary||primary.k<=(primary.thumb?2:1))){
      const c=primary;
      if(!c||c.thumb&&c.k===1||!c.thumb&&bridges.has(key(i)))base=1;
      else{
        const t=delta.fromBufferAttribute(position,i).sub(c.origin).dot(c.axis)/c.length;
        // Preserve the interdigital web when both adjacent roots
        // pull on it. It is still palm skin, not two superposed prints.
        base=1-smoothstep(t,.04,.40)*smoothstep(weight-web,.24,.77);
      }
      delta.fromBufferAttribute(position,i).sub(hand.origin);
      const y=delta.dot(hand.forward),t=y/hand.length,z=-delta.dot(hand.dorsal)/hand.length;
      // A low CMC weight at the wrist is a motion constraint. Fade
      // that contribution before it can stamp a knuckle at the cuff.
      if(!primary||c.thumb&&c.k===1)folds.setY(i,folds.getY(i)*smoothstep(t,.21,.42));
      const palm=Math.min(-surface.dot(hand.dorsal),.29+4*z)*smoothstep(t,0,.08);
      support+=base*(palm-support);
      base*=smoothstep(t,.015,.19);
      // Persist rest millimetres through the curved close-up patch.
      pads.setXY(i,1000*delta.dot(hand.radial),1000*y);
    }
    pads.setZ(i,support);
    pads.setW(i,base);
  }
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
    const digit=digits.indexOf(parts[2]);
    return {origin:points[i],axis:axis.normalize(),length,k,digit,thumb,sign:parts[1]==='Left'?1:-1};
  });
  const result=new BufferAttribute(new Float32Array(4*position.count),4);
  // Pack the millimetre chart, signed volar support and metacarpal
  // weight in the existing attribute slot, including on compact rigs.
  const pads=new BufferAttribute(new Float32Array(4*position.count),4);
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
  const hands=palmFrames(mesh);
  mapPalm(g,charts,hands,pads,result);
  thickness(g,result);
  g.setAttribute('digitPad',pads);
  g.setAttribute('digitChart',result);
  return hands;
}
