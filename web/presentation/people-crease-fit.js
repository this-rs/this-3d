import {Bone,MathUtils,Matrix3,Matrix4,Vector3} from 'three';
import {createPosture} from './people-posture.js';
import {createArticulation} from './people-articulation.js';
import {fitShoulderSlide,bindShoulderSlide} from './people-shoulder-slide.js';

const {clamp}=MathUtils;
const v=()=>new Vector3();

// Sample the same rotations as the interactive rig on a detached hierarchy.
// Leave both the bind pose and any actor currently using this rig untouched.
function calibrator({bones,boneInverses},solver){
  const chain=bones.map(b=>{
    const p=new Bone();p.name=b.name;
    p.position.copy(b.position);
    return p;
  });
  const movable=bones.map(b=>/^(Neck|Head|(Left|Right)(Shoulder|Arm|ForeArm|ElbowArc))/.test(b.name));
  const phalanges=bones.map(b=>/^(Left|Right)Hand(Index|Middle|Ring|Pinky|Thumb)[12]$/.test(b.name));
  const helpers=[];
  for(const [i,b] of bones.entries()){
    chain[bones.indexOf(b.parent)]?.add(chain[i]);
    if(i>=53){
      const target=chain[bones.indexOf(b.arm??b.elbow)];
      if(target)helpers.push({bone:chain[i],target,t:b.fraction??b.t});
    }
  }
  // No meshes are attached to this hierarchy, so posture only poses
  // bones and never starts another binding.
  const posture=createPosture(chain[0]);
  const articulation=createArticulation(chain[0]);
  return action=>{
    for(const b of chain)b.quaternion.identity();
    posture.update(0,false,0,action.reach);
    articulation.update(action);
    for(const {bone,target,t} of helpers){
      bone.position.copy(target.position);
      bone.quaternion.slerp(target.quaternion,t);
    }
    for(let i=0;i<53;i++)chain[i].quaternion.toArray(solver.input,4*i);
    chain[0].updateMatrixWorld(true);
    const matrices=chain.map((b,i)=>new Matrix4().multiplyMatrices(b.matrixWorld,boneInverses[i]));
    articulation.restore();posture.restore();
    // The next sample reuses WASM memory. Zero time excludes inertia
    // and prevents calibration history leaking into the first frame.
    return {matrices,movable:action.fingers||action.pinch||action.squeeze?phalanges:movable,
      values:solver.sample(0).slice(),raised:action.reach>.4,
      rotations:matrices.map(m=>new Matrix3().setFromMatrix4(m))};
  };
}

const ab=v(),ac=v(),cross=v();
// Dimensionless area penalty. Compare the transported bind normal
// to the actual posed triangle, independently of camera and handedness.
// A logarithmic tail keeps a single nearly degenerate UV sliver from
// dominating every neighbour on its one-ring.
function penalty({a,b,c,area,normal,shoulder}){
  cross.crossVectors(ab.subVectors(b.pos,a.pos),ac.subVectors(c.pos,a.pos));
  const size=cross.length()/area,signed=cross.dot(normal)/area;
  return (shoulder?9:4)*Math.min(1,Math.max(0,(shoulder?.58:.52)-size))**2+
    (shoulder?4.5:1.8)*Math.min(2,Math.max(0,.32-signed))**2+
    (shoulder?2.5:.24)*Math.log1p(Math.max(0,size-(shoulder?1.83:2.1)))**2;
}

// A transfer between two nonzero weights moves a vertex along the
// difference of the two transformed samples. Test both directions in
// quantized steps across all reference poses, keeping the sum unchanged.
function adjust(u,step){
  if(!u.limit)return;
  let cost=0;
  for(const f of u.faces)cost+=penalty(f);
  if(!cost)return;
  for(const s of u.samples)cost+=400*s.pos.distanceToSquared(s.initial);
  for(let a=1;a<4;a++)if(u.rest[a])for(let b=0;b<a;b++)if(u.rest[b]){
    let max=0;
    for(const state of u.samples){
      state.source.copy(state.pos);
      state.tangent.subVectors(state.x[a],state.x[b]);
      max=Math.max(max,state.tangent.length());
    }
    if(max<.002)continue;
    const stride=Math.ceil(255*step/max)/255;
    let best=0;
    for(const i of [-1,1]){
      const delta=clamp(stride*i,-u.weights[a],u.weights[b]);
      if(!delta)continue;
      let energy=0;
      for(const s of u.samples){
        s.pos.copy(s.source).addScaledVector(s.tangent,delta);
        const d=s.pos.distanceToSquared(s.initial);
        energy+=d*400;
        if(d>u.limit)energy=Infinity;
      }
      for(const f of u.faces){
        if(energy>=cost)break;
        energy+=penalty(f);
      }
      if(energy<cost){best=delta;cost=energy;}
    }
    for(const s of u.samples)s.pos.copy(s.source).addScaledVector(s.tangent,best);
    u.weights[a]+=best;u.weights[b]-=best;
  }
}

function fit(linkDelta,{geometry:g},poses,links,start,end,region){
  const digits=region==='digits',shoulder=region==='shoulder';
  const {position,skinWeight:w,skinIndex:j}=g.attributes;
  if(!g.index||!w||!j)return;
  const {index}=g,vertices=[],weld=new Map();
  const armholes=g.morphAttributes.position?.filter(m=>m.name==='left-shoulder'||m.name==='right-shoulder');
  // Only process triangles touched by one of the selected bones,
  // plus their fixed anchors. Keep UV duplicates on the same trajectory.
  // For finger flexion the primary bone defines the digit. Keep palm
  // and distal pad neighbours fixed during the proximal and PIP fit.
  const limb=poses[0].movable,slots=digits?1:4;
  const eligible=new Uint8Array(position.count),selected=new Uint8Array(position.count);
  for(let i=0;i<position.count;i++){
    const y=position.getY(i);
    if(y<start||y>end)continue;
    for(let k=0;k<slots;k++)if(w.getComponent(i,k)&&limb[j.getComponent(i,k)]){
      eligible[i]=1;
      break;
    }
  }
  for(let i=0;i<index.count;i+=3){
    const a=index.getX(i),b=index.getX(i+1),c=index.getX(i+2);
    if(eligible[a]||eligible[b]||eligible[c])selected[a]=selected[b]=selected[c]=1;
  }
  const temp=v(),base=v(),p=v(),axis=v(),normal=v();
  for(let i=0;i<position.count;i++){
    const y=position.getY(i);
    if(y<start||y>end)continue;
    if(!selected[i])continue;
    base.fromBufferAttribute(position,i);
    let point=weld.get(base.x);
    while(point&&(!point.base.equals(base)||point.ids.some((id,k)=>j.getComponent(i,k)!==id||w.getComponent(i,k)!==point.weights[k])))point=point.next;
    if(!point){
      const ids=[],weights=[];
      for(let k=0;k<4;k++){
        ids.push(j.getComponent(i,k));weights.push(w.getComponent(i,k));
      }
      const samples=poses.map(({matrices,values,raised})=>{
        linkDelta(links,i,values,0,p).add(base);
        if(raised&&armholes)for(const d of armholes)p.add(temp.fromBufferAttribute(d,i));
        const pos=v(),x=[];
        for(let k=0;k<4;k++)if(weights[k]){
          x[k]=p.clone().applyMatrix4(matrices[ids[k]]);
          pos.addScaledVector(x[k],weights[k]);
        }
        return {pos,x,initial:pos.clone(),source:v(),tangent:v()};
      });
      // A shoulder can turn through almost a half circle. Permit the
      // socket weights to travel further than the small hinges do.
      const limit=digits?eligible[i]*.0012**2:shoulder?.015**2:.005**2;
      point={base:base.clone(),samples,ids,weights,rest:weights.slice(),limit,faces:[],next:weld.get(base.x)};
      weld.set(base.x,point);
    }
    vertices[i]=point;
  }
  const active=new Set();
  for(let i=0;i<index.count;i+=3){
    const a=vertices[index.getX(i)],b=vertices[index.getX(i+1)],c=vertices[index.getX(i+2)];
    if(!a||!b||!c)continue;
    normal.crossVectors(ab.subVectors(b.base,a.base),ac.subVectors(c.base,a.base));
    const area=normal.length();
    if(area<1e-8)continue;
    // Also bound the correction by the shortest incident edge.
    for(const [u,z] of [[a,b],[b,c],[c,a]]){
      const limit=(shoulder?5:.65)*u.base.distanceToSquared(z.base);
      u.limit=Math.min(u.limit,limit);
      z.limit=Math.min(z.limit,limit);
    }
    for(const [id,{rotations}] of poses.entries()){
      axis.set(0,0,0);
      for(const u of [a,b,c])for(let k=0;k<4;k++)if(u.weights[k])
        axis.addScaledVector(temp.copy(normal).applyMatrix3(rotations[u.ids[k]]),u.weights[k]);
      const face={shoulder,a:a.samples[id],b:b.samples[id],c:c.samples[id],area,normal:axis.clone().normalize()};
      a.faces.push(face);b.faces.push(face);c.faces.push(face);
      if(penalty(face)>0){active.add(a);active.add(b);active.add(c);}
    }
  }
  const steps=[.001,.001,.0005,.0005,.00025,.00025,.000125,.00006,.00003];
  if(shoulder)steps.unshift(.003,.003,.002,.002,.001,.001);
  for(const step of steps){
    for(const u of active)adjust(u,step);
  }
  for(let i=0;i<vertices.length;i++){
    const u=vertices[i];
    if(!u)continue;
    for(let k=0;k<4;k++)w.setComponent(i,k,clamp(u.weights[k],0,1));
  }
}

const fitted=new WeakMap();
export function fitFolds(meshes,solver,linkDelta){
  const skeleton=meshes[0].skeleton;
  const {bones,boneInverses}=skeleton;
  if(bones.length<=53)return;
  if(meshes.every(m=>fitted.has(m.geometry)))return bindShoulderSlide(skeleton,fitted.get(meshes[0].geometry));
  const sample=calibrator(skeleton,solver);
  const height=name=>boneInverses[bones.findIndex(b=>b.name===name)].clone().invert().elements[13];
  const neck=height('Neck'),shoulder=height('LeftArm'),elbow=height('LeftForeArm');
  const length=shoulder-elbow;
  const input=solver.input.slice();
  function train(states,low,high,region){
    for(const [i,m] of meshes.entries())if(!fitted.has(m.geometry))
      fit(linkDelta,m,states,solver.links[i],low,high,region);
  }
  try{
    train([sample({elbow:1}),sample({reach:1,elbow:.97})],elbow-.42*length,elbow+.42*length);
    // Alternate joint-weight calibration with a tangential slide on the
    // shared tissue cage. Both directions of trunk twist anchor the rib
    // panel while the arm is low. Refine the weights on the moved surface.
    const overhead=sample({reach:1}),middle=sample({reach:.7});
    const forward=sample({squat:.92,elbow:.2,reach:.12});
    const poses=[overhead,middle,forward,sample({reach:.04,spine:.6}),sample({reach:.04,spine:-.6})];
    train(poses,shoulder-.58*length,neck-.24*length,'shoulder');
    const slide=fitShoulderSlide(meshes,solver,linkDelta,{overhead,middle,forward});
    train(poses,shoulder-.58*length,neck-.24*length,'shoulder');
    train([overhead,sample({neck:1}),sample({neck:-1})],neck-.25*length,neck+.17*length);
    const skin=meshes.findIndex(m=>m.material.name==='body');
    if(skin>=0&&!fitted.has(meshes[skin].geometry)){
      // The detached hierarchy uses the reference opposition angles.
      // The final pad-to-pad clearance and prop grip are fitted later
      // against this corrected hand surface by createFingers / fitHandle.
      const gestures=[sample({fingers:1}),sample({pinch:1}),sample({squeeze:1})];
      fit(linkDelta,meshes[skin],gestures,solver.links[skin],-Infinity,Infinity,'digits');
    }
    for(const {geometry} of meshes)fitted.set(geometry,slide);
    return bindShoulderSlide(skeleton,slide);
  }finally{
    solver.input.set(input);
  }
}
