import {Vector3,Vector4} from 'three';

// Fit a tapered shoulder and upper arm to the actual section of this
// body. Sample both sides together to average out triangle placement.
// The shoulder joint alone is several cm behind the deltoid centre.
export function fitHairContact(scene,ribbons,skull){
  const inv=ribbons.matrixWorld.clone().invert();
  const arm=scene.getObjectByName('LeftArm'),neck=scene.getObjectByName('Neck');
  const p=new Vector3(),joint=new Vector3(.15,-.20,-.041);
  if(arm){
    arm.updateWorldMatrix(true,false);
    p.setFromMatrixPosition(arm.matrixWorld).applyMatrix4(inv).sub(skull);
    if(p.x>.08&&p.x<.30)joint.copy(p);
  }
  const neckTop=new Vector3(0,-.055,-.022);
  if(neck){
    neck.updateWorldMatrix(true,false);
    neckTop.setFromMatrixPosition(neck.matrixWorld).applyMatrix4(inv).sub(skull);
  }
  const body=scene.getObjectByName('body');
  const skin=body?.children.find(m=>m.material?.name==='body')??body;
  const positions=skin?.geometry?.attributes.position;
  if(positions)skin.updateWorldMatrix(true,false);
  const width=joint.x;
  function section(x,y,z,r){
    let front=-Infinity,back=Infinity;
    if(positions){
      const matrix=inv.clone().multiply(skin.matrixWorld);
      for(let i=0;i<positions.count;i++){
        p.fromBufferAttribute(positions,i).applyMatrix4(matrix).sub(skull);
        if(Math.abs(Math.abs(p.x)-x)>.009||Math.abs(p.y-y)>.009)continue;
        front=Math.max(front,p.z);
        back=Math.min(back,p.z);
      }
      if(front-back>.054&&front-back<.27){
        z=(front+back)*.5;
        r=(front-back)*.5+.002;
      }
    }
    return new Vector4(x+skull.x,y+skull.y,z+skull.z,r);
  }
  const inner=section(.34*width,Math.max(-.180,joint.y+.021),-.021,.086);
  const cap=section(width,joint.y+.018,-.022,.052);
  const sleeve=section(width+.008,joint.y-.065,-.034,.046);
  const stem=new Vector4(skull.x,skull.y-.139,skull.z-.030,inner.w*.84);
  const throat=new Vector4().copy(neckTop.add(skull));
  throat.w=inner.w*.63;
  // xyz carry the animated centre in hair space. Radius is independent
  // of bone rotation and stays in w. Reuse these values across all LODs.
  const binds=[throat,stem,inner,cap,sleeve];
  for(let i=2;i<=4;i++){
    const v=binds[i].clone();
    v.x=2*skull.x-v.x;
    binds.push(v);
  }
  const contacts=binds.map(v=>v.clone());
  function place(i,matrix){
    p.copy(binds[i]).applyMatrix4(matrix);
    contacts[i].set(p.x,p.y,p.z,binds[i].w);
  }
  function update(pose){
    place(0,pose.nape.value);
    place(1,pose.shoulders.value);
    place(2,pose.shoulders.value);
    place(3,pose.leftArm.value);
    place(4,pose.leftArm.value);
    place(5,pose.shoulders.value);
    place(6,pose.rightArm.value);
    place(7,pose.rightArm.value);
  }
  return {contacts,update};
}
