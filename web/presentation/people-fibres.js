import {MathUtils,Vector3} from 'three';
const {smoothstep,clamp}=MathUtils;

// Compute in the unsplit bind pose, once. Directions are approximations of
// superficial fascicles. The anatomical atlas still determines insertions,
// cross-sections, side and how much of each muscle is visible through fat.
export function anatomy(bones){
  const anchors=new Map(bones.map(b=>[b,b.getWorldPosition(new Vector3())]));
  const at=name=>anchors.get(bones.find(b=>b.name===name));
  const limbs=[1,-1].map(side=>{
    const prefix=side>0?'Left':'Right';
    const hip=at(prefix+'UpLeg'),knee=at(prefix+'Leg'),ankle=at(prefix+'Foot');
    return [[hip,knee],[hip,knee],[knee,ankle],[at('Spine'),hip],[at(prefix+'Arm'),at(prefix+'ForeArm')]];
  });
  const a=at('Hips'),b=at('Spine3');
  function ribs(p,weight){
    if(!a||!b||b.y<=a.y||!weight)return;
    const h=(p.y-a.y)/(b.y-a.y);
    const falloff=weight*smoothstep(h,.03,.35)*(1-smoothstep(h,.87,1.15));
    if(!falloff)return;
    const chest=smoothstep(h,.32,.82),scale=(b.y-a.y)/.413;
    const front=smoothstep((p.z-a.z)/scale,-.07,.08);
    // Bucket handle expansion of the ribs and displacement of the upper
    // abdomen by the diaphragm. Keep the posterior wall nearly fixed.
    return new Vector3(.006*(.44+.56*chest)*clamp(p.x/(.14*scale),-1,1),
      .004*chest,(-.001+front*(.014-.004*chest))).multiplyScalar(falloff*scale);
  }
  // Opposite sides of the pelvis and front/back of a swinging thigh do
  // not experience the same acceleration. Cross-fade through the axis.
  function share(bone,p){
    const c=anchors.get(bone);
    if(bone.name==='Hips')return smoothstep(p.x-c.x,-.075,.075);
    if(bone.name.endsWith('UpLeg'))return smoothstep(p.z-c.z,-.075,.055);
    if(bone.name.endsWith('Leg'))return smoothstep(p.x-c.x,-.044,.044);
    return 0;
  }
  function fibre(p,n,k,belly,mm){
    const side=p.x>=0?1:-1,id=k+(side>0?0:5);
    const [start,end]=limbs[side>0?0:1][k];
    const weight=Math.sqrt(belly)/(1+.031*mm);
    const m={id,weight,belly,gain:0,shear:new Vector3()};
    if(!start||!end)return m;
    const axis=new Vector3().subVectors(end,start),length=axis.length();
    if(length<.01)return m;
    axis.divideScalar(length);
    const f=new Vector3().subVectors(p,start).dot(axis)/length;
    const lateral=clamp(side*(p.x-start.x-f*(end.x-start.x))/length,-.2,.2);
    // Vastus medialis extends further towards the patella. The medial
    // gastrocnemius belly is longer than the lateral head. Both taper well
    // above the Achilles. Avoid sharp borders at the two heads.
    let peak=.48,width=.32;
    if(k===0){peak=.52-.14*Math.tanh(12*lateral);axis.x-=side*lateral*.85;}
    if(k===1){peak=.43+.42*lateral;axis.x+=side*lateral*.7;}
    if(k===2){peak=.32-.06*Math.tanh(24*lateral);width=.23;axis.x-=side*lateral*1.6;}
    if(k===3){peak=.89;width=.67;axis.x+=side*.52;axis.z+=.27;}
    const strain=(peak-f)/width;
    const envelope=Math.exp(-strain*strain);
    m.belly*=.58+.6*envelope;
    // Shorten along the local tangent so this component adds no radial
    // volume. Do not normalize a foreshortened fibre at a joint.
    axis.normalize();
    m.shear.copy(axis).addScaledVector(n,-axis.dot(n))
      .multiplyScalar(.011*weight*strain*envelope);
    return m;
  }
  return {ribs,share,fibre};
}
