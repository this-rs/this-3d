import {BufferAttribute, DynamicDrawUsage, MathUtils, Vector3} from 'three';

// Normals on a bent sleeve must follow the actual stretched surface.
// Skinning alone only transports the rest normal, and knows nothing of
// the differential of the shoulder slide or any later contact impulses.
export function bindKnit(mesh,meshes=[]) {
  const g=mesh.geometry, {position,normal,skinIndex,skinWeight}=g.attributes;
  if(!normal||!g.index||!g.attributes.jointTurn)return;
  const count=position.count, ids=new Uint32Array(count), groups=new Map(),link=new Int32Array(count).fill(-1);
  const index=g.index.array;
  // Only average across genuine UV cuts. Two panels that merely touch
  // in the reference pose can separate when the actor raises an arm.
  for(let i=0;i<count;i++){
    let id=groups.get(position.getX(i));
    while(id!==undefined){
      if(position.getY(id)===position.getY(i)&&position.getZ(id)===position.getZ(i)&&
        [0,1,2,3].every(j=>skinIndex.getComponent(id,j)===skinIndex.getComponent(i,j)&&
          skinWeight.getComponent(id,j)===skinWeight.getComponent(i,j)))break;
      id=link[id]<0?undefined:link[id];
    }
    if(id===undefined){
      id=i;
      const x=position.getX(i);
      link[i]=groups.get(x)??-1;
      groups.set(x,i);
    }
    ids[i]=id;
  }
  const posed=new Float32Array(count*3),sum=new Float32Array(count*3);
  const a=new Vector3(),b=new Vector3(),c=new Vector3();
  const out=new BufferAttribute(new Float32Array(count*3),3).setUsage(DynamicDrawUsage);
  g.setAttribute('knitNormal',out);
  // Slightly ease the armhole of a sleeveless, tight-knit garment as the
  // upper arm leaves the flank. The cloth cage retains all its triangles.
  const shade=bindSleeveShade(mesh,ids);
  const ease=bindArmhole(mesh,ids)??fitWaist(mesh,meshes);
  return {
    ease,
    update(base,offset,matrices){
      sum.fill(0);
      for(let j=0;j<posed.length;j++)posed[j]=base[j]+offset[j];
      for(let j=0;j<index.length;j+=3){
        const i=index[j],k=index[j+1],l=index[j+2];
        a.fromArray(posed,i*3);
        b.fromArray(posed,k*3).sub(a).cross(c.fromArray(posed,l*3).sub(a));
        const u=3*ids[i],v=3*ids[k],w=3*ids[l];
        sum[u]+=b.x;sum[u+1]+=b.y;sum[u+2]+=b.z;
        sum[v]+=b.x;sum[v+1]+=b.y;sum[v+2]+=b.z;
        sum[w]+=b.x;sum[w+1]+=b.y;sum[w+2]+=b.z;
      }
      for(let i=0;i<count;i++){
        a.fromArray(sum,3*ids[i]).normalize();
        a.toArray(out.array,3*i);
      }
      shade?.(posed,matrices,sum,out);
      out.needsUpdate=true;
    },
    dispose(){g.deleteAttribute('knitNormal');if(shade)g.deleteAttribute('knitOpen');}
  };
}

function bindArmhole(mesh,ids){
  if(mesh.material.name!=='sports top')return;
  const {geometry:g,skeleton:s}=mesh, {position:p}=g.attributes;
  const sockets=['Left','Right'].map(side=>{
    const i=s.bones.findIndex(b=>b.name===side+'Arm');
    const elbow=s.bones.find(b=>b.name===side+'ForeArm');
    if(i<0||!elbow)return;
    const origin=new Vector3().setFromMatrixPosition(s.boneInverses[i].clone().invert());
    return {i,origin,length:elbow.position.length(),direction:elbow.position.clone().normalize()};
  });
  const neighbours=new Map(),edges=new Set();
  for(let j=0;j<g.index.count;j+=3)for(let k=0;k<3;k++){
    const i=ids[g.index.getX(j+k)],n=ids[g.index.getX(j+(k+1)%3)];
    const key=Math.min(i,n)*p.count+Math.max(i,n);
    if(edges.has(key))edges.delete(key);
    else edges.add(key);
    if(!neighbours.has(i))neighbours.set(i,new Set());
    neighbours.get(i).add(n);
    if(!neighbours.has(n))neighbours.set(n,new Set());
    neighbours.get(n).add(i);
  }
  const dist=new Float32Array(p.count).fill(Infinity);
  for(const key of edges)dist[Math.floor(key/p.count)]=dist[key%p.count]=0;
  const a=new Vector3(),b=new Vector3();
  for(let pass=0;pass<6;pass++)for(const [i,ring] of neighbours){
    if(dist[i]>=.030)continue;
    a.fromBufferAttribute(p,i);
    for(const n of ring)dist[n]=Math.min(dist[n],dist[i]+a.distanceTo(b.fromBufferAttribute(p,n)));
  }
  const band=[];
  for(let i=0;i<p.count;i++){
    const side=p.getX(i)>0?0:1,arm=sockets[side];
    if(!arm||dist[ids[i]]>=.030)continue;
    const {origin,length:l}=arm;
    const t=(origin.y-p.getY(i))/l;
    const sideWeight=1-MathUtils.smoothstep(Math.abs(p.getX(i)-origin.x)/l,.13,.32);
    const weight=sideWeight*MathUtils.smoothstep(t,-.029,.142)*(1-MathUtils.smoothstep(t,.34,.57))
      *(1-MathUtils.smoothstep(dist[ids[i]],.005,.030));
    if(weight>0)band.push({i,side,weight});
  }
  if(!band.length)return;
  const d=new Vector3(),normal=new Vector3();
  return (matrices,planes,offset)=>{
    for(const s of sockets)if(s){
      const m=matrices[s.i],{x,y,z}=s.direction;
      d.set(x*m[0]+y*m[4]+z*m[8],x*m[1]+y*m[5]+z*m[9],x*m[2]+y*m[6]+z*m[10]);
      s.open=MathUtils.smoothstep(1-d.dot(s.direction),.05,.97);
    }
    // Leave room for the folded elastic binding. Avoid applying the
    // extra thickness twice if contact already supplied the clearance.
    for(const {i,side,weight} of band){
      const j=4*i,k=3*i;
      normal.fromArray(planes,j);
      if(normal.lengthSq()<.5)continue;
      const current=planes[j+3]+normal.dot(d.fromArray(offset,k));
      const allowance=weight*sockets[side].open;
      if(allowance>0&&current<.0055)
        d.addScaledVector(normal,allowance*Math.min(.005,.0055-current)).toArray(offset,k);
    }
  };
}

// A wide waist can start inside a pull-over where the resting forearm
// indents the pattern. Nearest-surface contacts cannot distinguish the
// two sides of an already crossed layer. Size each flank once from the
// underlying hip and the waistband, excluding the moving arm and sleeve.
function fitWaist(mesh,meshes){
  if(mesh.material.name!=='sweater'||!meshes.length)return;
  const {skeleton:s,geometry:g}=mesh;
  const centre=name=>{
    const i=s.bones.findIndex(b=>b.name===name);
    return i<0?null:new Vector3().setFromMatrixPosition(s.boneInverses[i].clone().invert());
  };
  const hip=centre('Hips'),arm=centre('LeftArm'),elbow=centre('LeftForeArm');
  if(!hip||!arm||!elbow||Math.abs(arm.x)<1e-6)return;
  const top=elbow.y+.045,span=Math.abs(arm.x);
  const target=[],under=[];
  for(const m of meshes){
    if(m!==mesh&&m.material.name!=='body'&&![2,7].includes(m.material.userData?.this?.toile))continue;
    const {position:p,skinIndex:j,skinWeight:w}=m.geometry.attributes;
    const allowed=m.skeleton.bones.map(b=>/^(Hips|Spine\d*|(Left|Right)UpLeg)$/.test(b.name));
    for(let i=0;i<p.count;i++){
      const x=p.getX(i),y=p.getY(i),z=p.getZ(i);
      if(y>top||y<hip.y-.18||Math.abs(x)<.57*span)continue;
      let weight=0;
      for(let k=0;k<4;k++)if(allowed[j.getComponent(i,k)])weight+=w.getComponent(i,k);
      if(weight>.85)(m===mesh?target:under).push({i,x,y,z});
    }
  }
  const dents=[];
  for(const p of target){
    let gap=0;
    for(const q of under){
      const dy=p.y-q.y,dz=p.z-q.z,d2=dy*dy+dz*dz;
      if(d2>.019**2||p.x*q.x<0)continue;
      gap=Math.max(gap,Math.abs(q.x)-Math.abs(p.x)-22*d2);
    }
    if(gap>.001)dents.push({...p,lift:Math.min(.024,gap+.005)});
  }
  if(!dents.length)return;
  // Extend ease into neighbouring knit. Use a parabolic support
  // envelope over the inner layers and allow 6 mm of fleece and air.
  const band=[];
  for(const p of target){
    let slack=0;
    for(const q of dents){
      if(p.x*q.x<0)continue;
      const d=Math.sqrt((p.y-q.y)**2+(p.z-q.z)**2+.006**2);
      slack=Math.max(slack,q.lift-.36*(d-.006));
    }
    slack*=MathUtils.smoothstep(top-p.y,0,.048)*MathUtils.smoothstep(Math.abs(p.x)/span,.57,.84);
    if(!slack)continue;
    let outer=0;
    for(const q of under){
      const dy=p.y-q.y,dz=p.z-q.z,d2=dy*dy+dz*dz;
      if(d2>.05**2||p.x*q.x<0)continue;
      outer=Math.max(outer,Math.abs(q.x)-7*d2);
    }
    const blend=MathUtils.smoothstep(slack,0,.009);
    band.push({i:p.i,x:Math.sign(p.x),outer:outer+.006,blend,slack});
  }
  const {skinIndex:j,skinWeight:w}=g.attributes;
  return (matrices,planes,offset)=>{
    for(const {i,x,outer,blend,slack} of band){
      let dx=0,dy=0,dz=0;
      for(let k=0;k<4;k++){
        const m=matrices[j.getComponent(i,k)],d=x*w.getComponent(i,k);
        dx+=d*m[0];dy+=d*m[1];dz+=d*m[2];
      }
      const c=3*i;
      const shift=offset[c]*dx+offset[c+1]*dy+offset[c+2]*dz;
      const amount=(1-blend)*slack+blend*Math.max(0,outer-Math.abs(g.attributes.position.getX(i))-shift);
      offset[c]+=amount*dx;offset[c+1]+=amount*dy;offset[c+2]+=amount*dz;
    }
  };
}

// A trunk point can carry the baked shadow of an adjacent arm even if
// all its skinning weights belong to the spine. Compare the distance to
// the posed arm centreline with the original vector in the moving
// fabric frame. This detects a swing at constant distance, while
// preserving occlusion when the whole character turns or translates.
function bindSleeveShade(mesh,root){
  const g=mesh.geometry,s=mesh.skeleton;
  if(!s||!mesh.material.defines?.PEOPLE_ARM_AO)return;
  const {position:p,skinIndex:j,skinWeight:w}=g.attributes;
  const torso=s.bones.map(b=>/^(Hips|Spine\d*|(Left|Right)UpLeg)$/.test(b.name));
  const open=new BufferAttribute(new Float32Array(p.count),1).setUsage(DynamicDrawUsage);
  g.setAttribute('knitOpen',open);
  const a=new Vector3(),b=new Vector3(),c=new Vector3(),v=new Vector3(),d=new Vector3(),point=new Vector3();
  function distance(x,y){
    v.subVectors(y,x);
    const t=MathUtils.clamp(d.subVectors(point,x).dot(v)/Math.max(1e-10,v.lengthSq()),0,1);
    return d.addScaledVector(v,-t).length();
  }
  const arms=[];
  for(const side of ['Left','Right']){
    const ids=['Arm','ForeArm','Hand'].map(part=>s.bones.findIndex(b=>b.name===side+part));
    if(ids.includes(-1))continue;
    const rest=ids.map(id=>new Vector3().setFromMatrixPosition(s.boneInverses[id].clone().invert()));
    const scale=rest[0].distanceTo(rest[1]);
    if(scale<.01)continue;
    const band=[];
    for(let i=0;i<p.count;i++){
      point.fromBufferAttribute(p,i);
      if(point.x*rest[0].x<=0)continue;
      let weight=0;
      for(let k=0;k<4;k++)if(torso[j.getComponent(i,k)])weight+=w.getComponent(i,k);
      if(weight<=.55)continue;
      const upper=distance(rest[0],rest[1]),u=d.clone();
      const lower=distance(rest[1],rest[2]),gap=Math.min(upper,lower);
      if(upper>lower)u.copy(d);
      const support=MathUtils.smoothstep(weight,.55,.95)*(1-MathUtils.smoothstep(gap/scale,.32,.56));
      if(support>0)band.push({i,support,u});
    }
    arms.push({band,ids,rest,scale});
  }
  // The solved garment is often densely triangulated at the old imprint.
  // Integrate area normals over a compact piece of the knitted panel.
  // Sort on the long axis once. Only one copy of each UV point contributes.
  let ring;
  if(mesh.material.name==='sweater'){
    ring=new Map();
    for(const {band,scale} of arms){
      const ids=band.map(b=>b.i).filter(i=>root[i]===i).sort((a,b)=>p.getY(a)-p.getY(b));
      const reach=scale*.205;
      let first=0;
      for(const i of ids){
        const r=[];
        point.fromBufferAttribute(p,i);
        while(p.getY(ids[first])<point.y-reach)first++;
        for(let j=first;j<ids.length&&p.getY(ids[j])<=point.y+reach;j++)
          if(point.distanceToSquared(d.fromBufferAttribute(p,ids[j]))<reach*reach)r.push(ids[j]);
        ring.set(i,r);
      }
    }
  }
  function transform(target,origin,m){
    const {x,y,z}=origin;
    return target.set(x*m[0]+y*m[4]+z*m[8]+m[12],x*m[1]+y*m[5]+z*m[9]+m[13],x*m[2]+y*m[6]+z*m[10]+m[14]);
  }
  return (pose,matrices,sum,out)=>{
    for(const {band,ids,rest,scale} of arms){
      transform(a,rest[0],matrices[ids[0]]);
      transform(b,rest[1],matrices[ids[1]]);
      transform(c,rest[2],matrices[ids[2]]);
      for(const {i,support,u} of band){
        point.fromArray(pose,3*i);
        const upper=distance(a,b);
        v.copy(d);
        const lower=distance(b,c);
        if(upper<lower)d.copy(v);
        let x=0,y=0,z=0;
        for(let k=0;k<4;k++){
          const weight=w.getComponent(i,k);
          if(!weight)continue;
          const m=matrices[j.getComponent(i,k)];
          x+=weight*(m[0]*u.x+m[4]*u.y+m[8]*u.z);
          y+=weight*(m[1]*u.x+m[5]*u.y+m[9]*u.z);
          z+=weight*(m[2]*u.x+m[6]*u.y+m[10]*u.z);
        }
        const sweep=Math.sqrt((x-d.x)**2+(y-d.y)**2+(z-d.z)**2);
        open.array[i]=support*MathUtils.smoothstep(sweep/scale,.03,.19);
        if(!ring)continue;
        v.set(0,0,0);
        const k=3*i;
        const radius=scale*.125;
        for(const n of ring.get(root[i])){
          const h=3*n;
          const l2=(pose[k]-pose[h])**2+(pose[k+1]-pose[h+1])**2+(pose[k+2]-pose[h+2])**2;
          const q=Math.max(0,1-l2/(radius*radius));
          v.addScaledVector(d.fromArray(sum,h),q*q);
        }
        if(v.lengthSq()>1e-14)
          d.fromArray(out.array,k).lerp(v.normalize(),support*.96).normalize().toArray(out.array,k);
      }
    }
    open.needsUpdate=true;
  };
}
