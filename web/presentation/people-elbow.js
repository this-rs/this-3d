import {Bone,Skeleton,Vector3} from 'three';

const steps=12;
class Arc extends Bone{
  constructor(elbow,side,t){
    super();
    this.elbow=elbow;
    this.t=t;
    this.name=side+'ElbowArc'+t;
    elbow.parent.add(this);
  }
  updateMatrix(){
    this.position.copy(this.elbow.position);
    this.quaternion.identity().slerp(this.elbow.quaternion,this.t);
    super.updateMatrix();
  }
}

function extend(source,limbs){
  const bones=source.bones.slice(),inv=source.boneInverses.slice(),arcs=[];
  for(const {side,arm,forearm,hand} of limbs){
    const from=bones.indexOf(arm),to=bones.indexOf(forearm);
    if(from<0||to<0)continue;
    const palette=[from];
    for(let i=1;i<steps;i++){
      palette.push(bones.length);
      bones.push(new Arc(forearm,side>0?'Left':'Right',i/steps));
      inv.push(inv[to]);
    }
    palette.push(to);
    const origin=new Vector3().setFromMatrixPosition(inv[to].clone().invert());
    const axis=forearm.position.clone().normalize().add(hand.position.clone().normalize()).normalize();
    const length=(forearm.position.length()+hand.position.length())*.5;
    arcs.push({palette,from,to,origin,axis,length});
  }
  return {arcs,skeleton:new Skeleton(bones,inv)};
}

function fit(geometry,{palette,from,to,origin,axis,length}){
  const {position,skinWeight:w,skinIndex:j}=geometry.attributes;
  const d=new Vector3();
  for(let i=0;i<position.count;i++){
    d.fromBufferAttribute(position,i).sub(origin);
    if(d.lengthSq()>.33*length*length)continue;
    let a=-1,b=-1,empty=-1;
    for(let k=0;k<4;k++){
      if(!w.getComponent(i,k))empty=k;
      else if(j.getComponent(i,k)===from)a=k;
      else if(j.getComponent(i,k)===to)b=k;
    }
    if(a<0&&b<0)continue;
    if(a<0)a=empty;
    if(b<0)b=empty;
    if(a<0||b<0)continue;
    const total=w.getComponent(i,a)+w.getComponent(i,b);
    if(total<.30)continue;
    const s=d.dot(axis)/length;
    const t=Math.abs(s);
    if(t>=.50)continue;
    const dist=t<.30?.5-t*1.25:(.50-t)**2*3.125;
    const f=s<0?dist:1-dist;
    const at=f*steps,k=Math.min(steps-1,Math.floor(at));
    j.setComponent(i,a,palette[k]);
    j.setComponent(i,b,palette[k+1]);
    w.setComponent(i,a,total*(1-(at-k)));
    w.setComponent(i,b,Math.max(0,total-w.getComponent(i,a)));
  }
}

const fitted=new WeakSet();
export function bindElbows(meshes,limbs){
  const rigs=new Map(),layers=[];
  for(const mesh of meshes){
    const {geometry:g,skeleton}=mesh;
    if(!g.attributes.skinWeight||!g.attributes.skinIndex)continue;
    if(!rigs.has(skeleton))rigs.set(skeleton,extend(skeleton,limbs));
    const rig=rigs.get(skeleton);
    if(!rig.arcs.length)continue;
    if(!fitted.has(g)){
      for(const arc of rig.arcs)fit(g,arc);
      fitted.add(g);
    }
    mesh.skeleton=rig.skeleton;
    layers.push({mesh,skeleton});
  }
  return ()=>{
    for(const {mesh,skeleton} of layers)mesh.skeleton=skeleton;
    for(const [original,rig] of rigs){
      for(const helper of rig.skeleton.bones.slice(original.bones.length))helper.removeFromParent();
      rig.skeleton.dispose();
    }
  };
}
