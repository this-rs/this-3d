import {Vector3,Matrix3,MathUtils} from 'three';

const v=()=>new Vector3(),{smoothstep,clamp}=MathUtils;

// Build a sparse patch in bind space. A control point drives every skin
// and garment vertex attached to it, including coincident UV splits.
// Keep one ring of fixed anchors outside the movable shoulder band.
function patch(meshes,solver){
  const {bones,boneInverses}=meshes[0].skeleton;
  const origins=['Right','Left'].map(side=>{
    const i=bones.findIndex(b=>b.name===side+'Arm');
    return {socket:v().setFromMatrixPosition(boneInverses[i].clone().invert()),
      length:bones.find(b=>b.name===side+'ForeArm').position.length()};
  });
  const nodes=[],points=[],faces=[];
  const base=v(),d=v(),ab=v(),ac=v();
  for(let m=0;m<meshes.length;m++){
    const g=meshes[m].geometry,link=solver.links[m];
    const {position:p,normal:n,skinWeight:w,skinIndex:j}=g.attributes;
    if(!g.index||!n||!w||!j)continue;
    const ease=g.morphAttributes.position?.filter(a=>a.name==='left-shoulder'||a.name==='right-shoulder');
    const map=[];
    for(let i=0;i<p.count;i++){
      const side=p.getX(i)>0?1:0;
      const {socket,length}=origins[side];
      const t=(socket.y-p.getY(i))/length,r=Math.abs(p.getX(i)-socket.x)/length;
      if(t<-.26||t>.66||r>.41||link[4*i]===65535)continue;
      base.fromBufferAttribute(p,i);
      const a=(link[i*4+3]&255)/255,b=(link[i*4+3]>>8)/255;
      const anchors=[];
      const mobility=smoothstep(t,-.21,.04)*(1-smoothstep(t,.42,.61))*
        (1-smoothstep(r,.245,.37));
      for(let k=0;k<3;k++){
        const s=k===0?a:k===1?b:1-a-b;
        if(s<1e-8)continue;
        const id=link[4*i+k];
        const node=nodes[id]??={id,side,normal:v(),x:v(),links:[],faces:[],mobility:0};
        node.normal.addScaledVector(d.fromBufferAttribute(n,i),s);
        node.mobility=Math.max(node.mobility,mobility);
        anchors.push({node,s});
      }
      const point={base:base.clone(),pos:v(),rot:new Matrix3(),anchors,i,w,j,ease,link};
      for(const {node,s} of anchors)node.links.push({point,s,source:v(),tangent:v()});
      map[i]=point;
      points.push(point);
    }
    const idx=g.index;
    for(let i=0;i<idx.count;i+=3){
      const a=map[idx.getX(i)],b=map[idx.getX(i+1)],c=map[idx.getX(i+2)];
      if(!a||!b||!c)continue;
      const rest=v().crossVectors(ab.subVectors(b.base,a.base),ac.subVectors(c.base,a.base));
      const area=rest.length();
      if(area<1e-8)continue;
      const face={a,b,c,area,rest,normal:v()};
      faces.push(face);
      for(const q of [a,b,c])for(const {node} of q.anchors)
        if(node.faces.at(-1)!==face)node.faces.push(face);
    }
  }
  const moving=[];
  for(const u of nodes)if(u&&u.mobility>0&&u.normal.lengthSq()>1e-12){
    const n=u.normal.normalize();
    const a=ab.set(1,0,0).cross(n).lengthSq()>.1?ab.clone().normalize():v().set(0,0,1).cross(n).normalize();
    u.axes=[a,v().crossVectors(n,a)];
    moving.push(u);
  }
  return {moving,points,faces};
}

// The derivative of the skinned position with respect to a cage
// displacement is its barycentric weight times the blended linear map.
// Reuse that derivative for every trial step in this pose.
function project({points,faces,moving},linkDelta,{matrices,rotations,values,raised}){
  const ab=v(),ac=v(),d=v(),cross=v();
  for(const {i,w,j,ease,link,base,pos,rot} of points){
    const q=linkDelta(link,i,values,0,d).add(base);
    if(raised&&ease)for(const e of ease)q.add(ab.fromBufferAttribute(e,i));
    pos.set(0,0,0);
    rot.elements.fill(0);
    for(let k=0;k<4;k++){
      const s=w.getComponent(i,k),id=j.getComponent(i,k);
      if(!s)continue;
      pos.addScaledVector(ab.copy(q).applyMatrix4(matrices[id]),s);
      for(let l=0;l<9;l++)rot.elements[l]+=s*rotations[id].elements[l];
    }
  }
  for(const {a,b,c,rest,normal} of faces){
    normal.copy(rest).applyMatrix3(a.rot).add(d.copy(rest).applyMatrix3(b.rot))
      .add(d.copy(rest).applyMatrix3(c.rot)).normalize();
  }
  function penalty({a,b,c,area,normal}){
    cross.crossVectors(ab.subVectors(b.pos,a.pos),ac.subVectors(c.pos,a.pos));
    const size=cross.length()/area,signed=cross.dot(normal)/area;
    return 7*Math.max(0,.55-size)**2+3.4*Math.min(2,Math.max(0,.34-signed))**2+
      1.8*Math.log1p(Math.max(0,size-1.82))**2;
  }
  // Coordinate descent in the tangent plane. A displacement penalty
  // favours small slides. Neither axis moves a node through the skin.
  const active=moving.filter(u=>u.faces.some(penalty));
  for(const u of active)u.x.set(0,0,0);
  for(const step of [.003,.003,.002,.002,.0015,.001,.001,.00075,.0005,.0005,.00025,.000125]){
    for(const u of active){
      const amount=step*u.mobility;
      let cost=u.x.lengthSq()*700;
      for(const f of u.faces)cost+=penalty(f);
      if(!cost)continue;
      for(const a of u.axes){
        for(const z of u.links){
          z.source.copy(z.point.pos);
          z.tangent.copy(a).multiplyScalar(z.s).applyMatrix3(z.point.rot);
        }
        let best=0;
        for(const t of [amount,-amount]){
          const dist=d.copy(u.x).addScaledVector(a,t).lengthSq();
          if(dist>(.010*u.mobility)**2)continue;
          for(const z of u.links)z.point.pos.copy(z.source).addScaledVector(z.tangent,t);
          let score=dist*700;
          for(const f of u.faces){
            score+=penalty(f);
            if(score>cost)break;
          }
          if(score<cost){best=t;cost=score;}
        }
        for(const z of u.links)z.point.pos.copy(z.source).addScaledVector(z.tangent,best);
        u.x.addScaledVector(a,best);
      }
    }
  }
  const out=[[],[]];
  for(const {id,side,x} of active)if(x.lengthSq()>1e-12)out[side].push(id*8,x.x,x.y,x.z);
  return out.map(data=>new Float32Array(data));
}

// Offsets occupy the first three floats of each eight-float Live record.
// Leave the normal and the solver's separate inertia history intact.
function apply(values,field,weight){
  if(weight<=0)return;
  for(let i=0;i<field.length;i+=4){
    const k=field[i];
    values[k]+=weight*field[i+1];
    values[k+1]+=weight*field[i+2];
    values[k+2]+=weight*field[i+3];
  }
}

export function fitShoulderSlide(meshes,solver,linkDelta,poses){
  const surface=patch(meshes,solver),fields=[{},{}];
  for(const [name,state] of Object.entries(poses)){
    const offsets=project(surface,linkDelta,state);
    for(const side of [0,1]){
      fields[side][name]=offsets[side];
      // The second weight fit must see the displaced reference poses.
      apply(state.values,offsets[side],1);
    }
  }
  return fields;
}

// Blend continuously in the thoracic frame, independently per side.
// Nothing is added when only the elbow, wrist or fingers move.
export function bindShoulderSlide({bones},fields){
  const arms=['Right','Left'].map((side,i)=>({
    arm:bones.find(b=>b.name===side+'Arm'),
    along:bones.find(b=>b.name===side+'ForeArm').position.clone().normalize(),
    ...fields[i],
  }));
  const dir=v();
  return values=>{
    for(const {arm,along,forward,middle,overhead} of arms){
      dir.copy(along).applyQuaternion(arm.quaternion).applyQuaternion(arm.parent.quaternion);
      const angle=Math.acos(clamp(-dir.y,-1,1));
      const front=smoothstep(dir.z,.55,.95),up=smoothstep(angle,2.05,2.95)*(1-front);
      apply(values,forward,front);
      apply(values,overhead,up);
      apply(values,middle,smoothstep(angle,.39,2.05)*(1-front-up));
    }
  };
}
