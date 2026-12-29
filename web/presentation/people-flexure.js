// Flexor side of each crease, measured from the person's own joint in
// the bind pose. Units in mm. Never use the standing height of a model
// to guess where a crease belongs on another body.
import {BufferAttribute,Vector3,MathUtils} from 'three';
const folds=[
  ['ForeArm','Arm',1,22],['Leg','UpLeg',-1,31],['UpLeg','Hips',1,42],['Hand','ForeArm',1,13],
];
export function flexures(bones){
  const joints=[];
  for(const side of ['Left','Right'])for(const [name,parent,front,width] of folds){
    const bone=bones.find(b=>b.name===side+name);
    if(!bone)continue;
    const origin=bone.getWorldPosition(new Vector3());
    // The local Y axis of the bone is not necessarily the limb axis.
    const axis=bone.position.clone().normalize().negate();
    const forward=new Vector3(0,0,front);
    forward.addScaledVector(axis,-axis.dot(forward)).normalize();
    joints.push({bone,origin,axis,front,forward,width,id:bones.indexOf(bone),
      parent:bones.findIndex(b=>b.name===(parent==='Hips'?parent:side+parent))});
  }
  const load=new Float32Array(8);
  function update(){
    for(let i=0;i<joints.length;i++){
      const {bone,front}=joints[i],q=bone.quaternion;
      // Flexing a limb pointing down puts the forward side under
      // compression for a negative turn about X. Ignore axial twist.
      load[i]=MathUtils.smoothstep(-front*q.x*Math.sign(q.w),.035,.62);
    }
  }
  const p=new Vector3();
  function bind(g){
    const {position,skinWeight,skinIndex}=g.attributes;
    const a=new BufferAttribute(new Float32Array(position.count*4),4);
    for(let i=0;i<position.count;i++){
      let best=0;
      for(let j=0;j<joints.length;j++){
        const {id,parent,axis,origin,width,forward}=joints[j];
        p.fromBufferAttribute(position,i).sub(origin).multiplyScalar(1000);
        const along=p.dot(axis);
        if(Math.abs(along)>width*2.7)continue;
        const inward=p.dot(forward);
        if(inward<=0||p.lengthSq()>width*width*29)continue;
        let support=0;
        for(let k=0;k<4;k++){
          const index=skinIndex.getComponent(i,k);
          if(index===id||index===parent)support+=skinWeight.getComponent(i,k);
        }
        const weight=support*MathUtils.smoothstep(inward/p.length(),.08,.72)*
          (1-MathUtils.smoothstep(Math.abs(along)/width,1.3,2.7));
        if(weight<=best)continue;
        best=weight;
        a.setXYZW(i,j,along+.11*p.x*Math.sign(origin.x),weight,width);
      }
    }
    g.setAttribute('jointLine',a);
  }
  return {update,bind,load};
}

export const jointSurface=/* glsl */`
attribute vec4 jointLine;
uniform float jointLoad[8];
varying vec3 foldCoord;
float flexion(){
  float w=jointLine.z*jointLoad[int(jointLine.x)];
  float d=jointLine.y/max(1.,jointLine.w);
  foldCoord=vec3(jointLine.y,1.,jointLine.w)*w;
  // A shallow groove and its two shoulders, in metres.
  return .0015*w*(.63*exp(-d*d*.98)-1.48*exp(-d*d*4.2));
}
`;
