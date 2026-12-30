import {Bone,MathUtils,Skeleton,Vector3} from 'three';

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

// When a thick sleeve touches the ribs in bind position, a purely spatial
// fit can assign part of the torso to the upper arm, or vice versa. A band
// cut across the elbow separates the two panels by edge connectivity.
function separatePanels(g,{origin,length,from,to},bones){
  const {position:p,skinIndex:j,skinWeight:w}=g.attributes;
  const {index}=g,inside=new Int32Array(p.count).fill(-1);
  const target=bones.map(b=>b.name.startsWith(bones[from].name)||b===bones[to]);
  const torso=bones.map(b=>/^(Spine[0-3]?|Hips)$/.test(b.name));
  // Do not cut the influence at the same height on all panels. Some
  // garments have a low armhole, with the UV boundary near the elbow.
  if(!g.boundingBox)g.computeBoundingBox();
  // A cropped top never crosses the elbow. Extending an elbow fit onto
  // its lower edge would move the calibrated chest and armhole instead.
  const reachesHinge=g.boundingBox.min.y<=origin.y;
  const thickness=length*(reachesHinge?.74:.38);
  let mixed=false;
  for(let i=0;i<p.count;i++){
    if(Math.abs(p.getY(i)-origin.y)>thickness)continue;
    inside[i]=i;
    let arm=false,chest=false;
    for(let k=0;k<4;k++)if(w.getComponent(i,k)){
      arm||=target[j.getComponent(i,k)];chest||=torso[j.getComponent(i,k)];
    }
    mixed||=arm&&chest;
  }
  if(!mixed)return;
  function root(i){
    while(inside[i]!==i)i=inside[i]=inside[inside[i]];
    return i;
  }
  function link(a,b){
    if(inside[a]>=0&&inside[b]>=0)inside[root(a)]=root(b);
  }
  for(let k=0;k<index.count;k+=3){
    const a=index.getX(k),b=index.getX(k+1),c=index.getX(k+2);
    link(a,b);link(b,c);link(c,a);
  }
  const score=new Float32Array(p.count),count=new Uint32Array(p.count);
  for(let i=0;i<p.count;i++)if(inside[i]>=0){
    const id=root(i);
    for(let k=0;k<4;k++){
      const bone=j.getComponent(i,k);
      score[id]+=w.getComponent(i,k)*(target[bone]?1:torso[bone]?-1:0);
    }
    count[id]++;
  }
  for(let i=0;i<p.count;i++)if(inside[i]>=0){
    const id=root(i),mean=score[id]/count[id];
    if(count[id]<20||Math.abs(mean)<.6)continue;
    let arm=0,chest=0,socket=false;
    for(let k=0;k<4;k++){
      const bone=j.getComponent(i,k);
      if(target[bone]){
        arm+=w.getComponent(i,k);
        if(bone!==from&&bone!==to&&w.getComponent(i,k))socket=true;
      }
      if(torso[bone])chest+=w.getComponent(i,k);
    }
    // A pure forearm must retain the elbow arc below the hinge. Only a
    // mixed assignment or an upper-arm socket can leak thoracic motion.
    if(!arm||(!chest&&!(reachesHinge&&socket&&mean>0&&p.getY(i)>origin.y)))continue;
    const along=Math.abs(p.getY(i)-origin.y)/length;
    const fade=MathUtils.smoothstep(along,.38,.74);
    if(mean>0){
      if(!fade){
        j.setXYZW(i,from,to,0,0);
        w.setXYZW(i,1,0,0,0);
        continue;
      }
      // A shoulder socket with a partial arc is not a rigid humerus.
      // Interpolate towards the arm itself, not just its family weight.
      let slot=0;
      for(let k=0;k<4;k++){
        if(j.getComponent(i,k)===from){slot=k;break;}
        if(w.getComponent(i,k)<w.getComponent(i,slot))slot=k;
      }
      let total=0;
      for(let k=0;k<4;k++)if(k!==slot){
        w.setComponent(i,k,w.getComponent(i,k)*fade);
        total+=w.getComponent(i,k);
      }
      j.setComponent(i,slot,from);
      w.setComponent(i,slot,Math.max(0,1-total));
    }else{
      // Retain the ratios inside each family. Quantise the largest
      // contributor by subtraction so the total weight remains exactly 1.
      const assigned=arm*fade;
      let total=0,big=0;
      for(let k=0;k<4;k++){
        const f=target[j.getComponent(i,k)]?assigned/arm:(1-assigned)/(1-arm);
        w.setComponent(i,k,w.getComponent(i,k)*f);
        total+=w.getComponent(i,k);
        if(w.getComponent(i,k)>w.getComponent(i,big))big=k;
      }
      w.setComponent(i,big,w.getComponent(i,big)+1-total);
    }
  }
}

function fit(geometry,{palette,from,to,origin,axis,length},garment){
  const {position,skinWeight:w,skinIndex:j}=geometry.attributes;
  const d=new Vector3();
  for(let i=0;i<position.count;i++){
    d.fromBufferAttribute(position,i).sub(origin);
    // A thick sleeve can cross the spherical skin support halfway
    // through an elbow ring. Its arm weights already identify the panel.
    // Use the axial interval below so all radii travel on the same arc.
    if(!garment&&d.lengthSq()>.33*length*length)continue;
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
    // Cubic falloff at the attachment: both derivatives vanish at
    // mid-shaft. Preserve the slope at the hinge to keep the inner
    // crease mobile without dragging the entire biceps into flexion.
    const u=2*t;
    const dist=.5*(1-u)**3*(1+2*u+2.4*u*u);
    const f=s<0?dist:1-dist;
    const at=f*steps,k=Math.min(steps-1,Math.floor(at));
    j.setComponent(i,a,palette[k]);
    j.setComponent(i,b,palette[k+1]);
    w.setComponent(i,a,total*(1-(at-k)));
    w.setComponent(i,b,Math.max(0,total-w.getComponent(i,a)));
  }
}

// A top's hem rests on the pelvis. Let a fifth of the thigh motion drag
// it when a separate hip channel is available. Maintain skin clearance
// via the contact solve instead of pinning a sweater to the knees.
// Preserve all other weights including the spine and packed byte totals.
function fitHem(g,bones){
  const {skinIndex:j,skinWeight:w}=g.attributes;
  const hip=bones.findIndex(b=>b.name==='Hips');
  if(hip<0)return;
  const legs=bones.map(b=>/^(Left|Right)UpLeg$/.test(b.name));
  for(let i=0;i<j.count;i++){
    let seat=-1;
    for(let k=0;k<4;k++)if(j.getComponent(i,k)===hip)seat=k;
    for(let k=0;k<4;k++){
      const v=w.getComponent(i,k);
      if(!v||!legs[j.getComponent(i,k)])continue;
      if(seat<0)j.setComponent(i,k,hip);
      else{
        w.setComponent(i,k,.2*v);
        w.setComponent(i,seat,w.getComponent(i,seat)+(v-w.getComponent(i,k)));
      }
    }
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
      for(const arc of rig.arcs){
        if(mesh.material.name!=='body'&&g.index)separatePanels(g,arc,skeleton.bones);
        fit(g,arc,mesh.material.name!=='body');
      }
      if(mesh.material.name!=='body'&&g.morphAttributes.position?.length===4)fitHem(g,rig.skeleton.bones);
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
