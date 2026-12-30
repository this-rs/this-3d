import {BufferAttribute,DynamicDrawUsage,MathUtils,Matrix4,Vector3} from 'three';

const v=()=>new Vector3();
const {smoothstep}=MathUtils;
const clothTravel=.033;
const dynamic=(g,k)=>{
  const a=new BufferAttribute(new Float32Array(3*g.attributes.position.count),3).setUsage(DynamicDrawUsage);
  g.setAttribute(k,a);
  return a;
};

// Bind-space support follows the actual proportions of each arm. Keep a
// fixed boundary around the sliding patch, including the adjoining torso.
function support({bones,boneInverses}){
  const centre=name=>{
    const i=bones.findIndex(b=>b.name===name);
    return i<0?null:v().setFromMatrixPosition(boneInverses[i].clone().invert());
  };
  const arms=[];
  for(const side of ['Left','Right']){
    const socket=centre(side+'Arm'),elbow=centre(side+'ForeArm');
    if(!socket||!elbow)continue;
    const length=socket.distanceTo(elbow);
    if(length>.01)arms.push({socket,elbow,length});
  }
  if(!arms.length)return;
  const neck=centre('Neck'),head=centre('Head');
  return (p,sleeveOnly=false)=>{
    let weight=0;
    for(const {socket,elbow,length:l} of arms){
      const t=(socket.y-p.y)/l;
      const span=Math.hypot(p.x-socket.x,p.z-socket.z)/l;
      const shoulder=smoothstep(t,-.43,-.29)*(1-smoothstep(t,.62,.78))*(1-smoothstep(span,.48,.61));
      const hinge=1-smoothstep(p.distanceTo(elbow)/l,.48,.63);
      weight=Math.max(weight,sleeveOnly?0:shoulder,hinge);
    }
    if(!sleeveOnly&&neck&&head){
      const l=arms[0].length;
      const nape=smoothstep(p.y,neck.y-.25*l,neck.y-.15*l)*(1-smoothstep(p.y,head.y,head.y+.05*l));
      weight=Math.max(weight,nape*(1-smoothstep(Math.hypot(p.x-neck.x,p.z-neck.z)/l,.35,.47)));
    }
    return weight;
  };
}

const ab=v(),ac=v(),axis=v(),temp=v(),ga=v(),gb=v(),gc=v();
const area=(a,b,c,n)=>n.crossVectors(ab.subVectors(b,a),ac.subVectors(c,a));
function patch({geometry:g,skeleton},limit,skin){
  const weight=support(skeleton);
  if(!weight||!g.index)return;
  const {position,skinWeight,skinIndex}=g.attributes;
  if(!skin){
    const arm=skeleton.bones.findIndex(b=>b.name==='LeftArm');
    const elbow=skeleton.bones.find(b=>b.name==='LeftForeArm');
    if(arm>=0&&elbow){
      if(!g.boundingBox)g.computeBoundingBox();
      const shoulder=skeleton.boneInverses[arm].clone().invert().elements[13];
      if(g.boundingBox.max.y<shoulder-.26*elbow.position.length())return;
    }
  }
  const mobile=new Float32Array(position.count),selected=new Uint8Array(position.count);
  const index=g.index.array;
  let active=0;
  for(let i=0;i<position.count;i++){
    // Fabric tension can propagate past the local joint support into a
    // cuff or hem. Monitor every face of a top, including the transitions.
    mobile[i]=skin?weight(temp.fromBufferAttribute(position,i)):1;
    if(mobile[i])active++;
  }
  if(!active)return;
  for(let j=0;j<index.length;j+=3){
    const a=index[j],b=index[j+1],c=index[j+2];
    if(mobile[a]||mobile[b]||mobile[c])selected[a]=selected[b]=selected[c]=1;
  }
  const points=[],faces=[],weld=new Map(),vertices=[];
  for(let i=0;i<position.count;i++){
    if(!selected[i])continue;
    temp.fromBufferAttribute(position,i);
    let u=weld.get(temp.x);
    // Separate panels can coincide in the bind pose and then follow
    // different bones. Only weld true copies of the same moving point.
    while(u&&(!temp.equals(u.base)||u.blend.some(({id,w,k})=>
      id!==skinIndex.getComponent(i,k)||w!==skinWeight.getComponent(i,k))))u=u.next;
    if(!u){
      const blend=[];
      for(let j=0;j<4;j++){
        const w=skinWeight.getComponent(i,j);
        if(w)blend.push({id:skinIndex.getComponent(i,j),w,k:j});
      }
      u={base:temp.clone(),i,ids:[],blend,faces:[],source:v(),p:v(),r:new Float64Array(9),
        radius:limit*mobile[i],free:mobile[i],sleeve:skin?0:weight(temp,true),next:weld.get(temp.x)};
      weld.set(temp.x,u);
      points.push(u);
    }
    u.ids.push(i);
    vertices[i]=u;
  }
  for(let i=0;i<index.length;i+=3){
    const a=vertices[index[i]],b=vertices[index[i+1]],c=vertices[index[i+2]];
    if(!a||!b||!c||!(a.free||b.free||c.free))continue;
    const n=area(a.base,b.base,c.base,v()),rest=n.length();
    if(rest<1e-10)continue;
    n.divideScalar(rest);
    const quality=2*Math.sqrt(3)*rest/(ab.lengthSq()+ac.lengthSq()+b.base.distanceToSquared(c.base));
    const f={a,b,c,n,rest,quality,normal:v(),version:0};
    faces.push(f);a.faces.push(f);b.faces.push(f);c.faces.push(f);
  }
  return {points:points.filter(u=>u.faces.length),faces,vertices:skin?null:vertices};
}

// The orientation reference uses the same weighted rotations as the
// renderer. Translation and floating-origin changes cancel identically.
function transport({a:{r:a},b:{r:b},c:{r:c},n:{x,y,z},normal}){
  normal.set((a[0]+b[0]+c[0])*x+(a[3]+b[3]+c[3])*y+(a[6]+b[6]+c[6])*z,
    (a[1]+b[1]+c[1])*x+(a[4]+b[4]+c[4])*y+(a[7]+b[7]+c[7])*z,
    (a[2]+b[2]+c[2])*x+(a[5]+b[5]+c[5])*y+(a[8]+b[8]+c[8])*z).normalize();
}

function move(u,g,s,planes,data){
  if(!u.free)return;
  temp.subVectors(u.p,u.source).addScaledVector(g,s*u.free);
  if(planes){
    // Each seam copy can see a different skin plane. Inward motion
    // consumes free space only, preserving the existing skin projection.
    for(const i of u.ids){
      const j=4*i,k=3*i,x=planes[j],y=planes[j+1],z=planes[j+2];
      const slack=Math.max(0,planes[j+3]+data[k]*x+data[k+1]*y+data[k+2]*z);
      const depth=-slack-temp.x*x-temp.y*y-temp.z*z;
      if(depth>0){temp.x+=depth*x;temp.y+=depth*y;temp.z+=depth*z;}
    }
    if(u.ids.length>1)for(const i of u.ids){
      const j=4*i,k=3*i,x=planes[j],y=planes[j+1],z=planes[j+2];
      const slack=Math.max(0,planes[j+3]+data[k]*x+data[k+1]*y+data[k+2]*z);
      if(temp.x*x+temp.y*y+temp.z*z < -slack-1e-9)return;
    }
  }
  if(temp.lengthSq()>u.radius*u.radius)temp.setLength(u.radius);
  u.p.addVectors(u.source,temp);
}

// Equal-and-opposite gradients of projected double area. The interval
// leaves ordinary bending free, but limits collapse, excessive stretch
// and reversal in the *current* pose, including mixed twist and flexion.
function project({a,b,c,rest,normal},planes,data,low,high,orientation){
  const n=area(a.p,b.p,c.p,axis),size=n.length(),signed=n.dot(normal);
  const minSigned=orientation*rest;
  const desired=Math.max(low*rest,Math.min(high*rest,size));
  if(Math.abs(desired-size)<.001*rest&&signed>=minSigned)return false;
  if(signed*desired>=minSigned*size&&size>1e-18)temp.copy(n).multiplyScalar(desired/size);
  else{
    temp.copy(n).addScaledVector(normal,-signed);
    if(temp.lengthSq()>1e-22)temp.setLength(Math.sqrt(desired**2-minSigned**2)).addScaledVector(normal,minSigned);
    else temp.copy(normal).multiplyScalar(desired);
  }
  n.subVectors(temp,n);
  const error=n.length();
  if(error<.001*rest)return false;
  n.divideScalar(error);
  ga.subVectors(b.p,c.p).cross(n);
  gb.copy(ac).cross(n);
  gc.crossVectors(n,ab);
  const norm=a.free*ga.lengthSq()+b.free*gb.lengthSq()+c.free*gc.lengthSq();
  if(norm<1e-18)return false;
  // Over-relax the local step to propagate tension across a deep fold.
  // The hard motion ball and one-sided skin constraints still apply.
  const step=1.28*error/norm;
  move(a,ga,step,planes,data);move(b,gb,step,planes,data);move(c,gc,step,planes,data);
  return true;
}

export function bindJointPatch(mesh,linkDelta){
  const skin=!!linkDelta,g=mesh.geometry;
  // A fabric sleeve can slide farther than the underlying skin when
  // the humerus lifts against the ribs. Both limits are in actor metres.
  const model=patch(mesh,skin?.008:clothTravel,skin);
  if(!model)return;
  const {points,faces,vertices}=model;
  const turn=dynamic(g,'jointTurn'),offset=skin?dynamic(g,'jointOffset'):null;
  const pending=[[],[]],before=v(),after=v(),p=v();
  const palette=skin&&mesh.skeleton.bones.map(()=>new Matrix4());
  const links=g.attributes.liveLink.array;
  // A UV split must have the same material pressure on either side.
  // Normalise across all incident faces before smoothing skin contact.
  const seams=skin?[]:points.filter(({i,ids})=>ids.length>1&&ids.every(j=>
    links[4*i]===links[4*j]&&links[4*i+1]===links[4*j+1]&&
    links[4*i+2]===links[4*j+2]&&links[4*i+3]===links[4*j+3]));
  function bindPressure(degree){
    for(const {ids} of seams){
      let n=1;
      for(const id of ids)n+=degree[id]-1;
      for(const id of ids)degree[id]=n;
    }
  }
  function joinPressure(sums,raw){
    for(const {ids,i} of seams){
      let x=0,y=0,z=0;
      for(const id of ids){
        x+=sums[3*id];y+=sums[3*id+1];z+=sums[3*id+2];
      }
      const d=ids.length-1;
      x-=d*raw[3*i];y-=d*raw[3*i+1];z-=d*raw[3*i+2];
      for(const id of ids){
        sums[3*id]=x;sums[3*id+1]=y;sums[3*id+2]=z;
      }
    }
  }
  // With two fixed vertices a face's area vector is affine in the motion
  // of the third. Keep garment-layer displacements inside a conservative
  // convex interval so they cannot undo the immediately preceding fit.
  const change=v(),delta=v(),edge=v();
  function slide(index,dx,dy,dz){
    const u=vertices[index];
    if(!u)return 1;
    delta.set(dx,dy,dz);
    let scale=1;
    for(const {a,b,c,rest,normal} of u.faces){
      const n=area(a.p,b.p,c.p,axis),size=n.length();
      if(u===a)edge.subVectors(b.p,c.p);
      else if(u===b)edge.subVectors(c.p,a.p);
      else edge.subVectors(a.p,b.p);
      change.crossVectors(delta,edge);
      const signed=change.dot(normal),lower=change.dot(n),upper=temp.addVectors(n,change).length()-size;
      if(signed<0)scale=Math.min(scale,(n.dot(normal)-.06*rest)/-signed);
      if(lower<0)scale=Math.min(scale,(size-.40*rest)*size/-lower);
      if(upper>0)scale=Math.min(scale,(2.25*rest-size)/upper);
      if(scale<=0)return 0;
    }
    u.p.addScaledVector(delta,scale);
    return scale;
  }
  let version=0,dirty=false;
  function revisit(u,next){
    for(const f of u.faces)if(f.version!==version){
      f.version=version;
      next.push(f);
    }
  }
  function solve(matrices,source,data,planes,values){
    const reset=dirty;
    if(reset){turn.array.fill(0);if(offset)data.fill(0);dirty=false;}
    for(const u of points){
      if(!skin)u.radius=clothTravel*u.free;
      const {r,i}=u;
      r.fill(0);
      let tx=0,ty=0,tz=0;
      for(const {id,w} of u.blend){
        const m=matrices[id];
        r[0]+=w*m[0];r[1]+=w*m[1];r[2]+=w*m[2];
        r[3]+=w*m[4];r[4]+=w*m[5];r[5]+=w*m[6];
        r[6]+=w*m[8];r[7]+=w*m[9];r[8]+=w*m[10];
        if(skin){tx+=w*m[12];ty+=w*m[13];tz+=w*m[14];}
      }
      if(skin){
        linkDelta(links,i,values,0,p).add(u.base);
        const morph=g.morphAttributes.position;
        if(morph)for(let k=0;k<morph.length;k++)
          p.addScaledVector(temp.fromBufferAttribute(morph[k],i),mesh.morphTargetInfluences[k]);
        u.source.set(r[0]*p.x+r[3]*p.y+r[6]*p.z+tx,
          r[1]*p.x+r[4]*p.y+r[7]*p.z+ty,r[2]*p.x+r[5]*p.y+r[8]*p.z+tz);
      }else u.source.fromArray(source,3*i).add(temp.fromArray(data,3*i));
      u.p.copy(u.source);
    }
    // First fit to a narrow range. As pressure propagates, allow a little
    // more elastic strain so adjacent faces stop fighting one another.
    // The full patch is visited once. Only unresolved neighbourhoods
    // consume the remaining sweeps, even at maximum arm elevation.
    let sweep=faces;
    // Deep sleeves may need several passes to release a crease pinned
    // by its two neighbours. Only the unresolved ring is revisited.
    const sweeps=skin?80:160;
    for(let i=0;i<sweeps&&sweep.length;i++){
      const relax=smoothstep(i,16,46);
      const low=.48-.07*relax,high=1.95+.25*relax,orientation=.18-.095*relax;
      // A deep elbow crease can be pinned between a skin plane and the travel
      // bound. Only let cloth still facing backwards draw an extra
      // 1.5 mm of slack from the sleeve. Reset this allowance each frame.
      if(!skin&&i===60)for(const {a,b,c,normal} of sweep){
        if(area(a.p,b.p,c.p,axis).dot(normal)>=0)continue;
        for(const u of [a,b,c])u.radius=clothTravel*u.free+.0015*u.sleeve;
      }
      const next=pending[i%2];
      next.length=0;version++;
      if(i>=sweeps-2)sweep.sort((f,g)=>g.quality-f.quality);
      for(const f of sweep){
        if(!i)transport(f);
        if(project(f,planes,data,low,high,orientation)){
          revisit(f.a,next);revisit(f.b,next);revisit(f.c,next);
        }
      }

      sweep=next;
    }
    for(const u of points){
      const seam=!skin&&u.ids.length>1;
      const orient=skin&&u.free&&g.attributes.normal;
      if(u.p.equals(u.source)&&!seam&&!orient)continue;
      dirty=true;
      before.set(0,0,0);after.set(0,0,0);
      for(const {a,b,c} of u.faces){
        before.add(area(a.source,b.source,c.source,temp));
        after.add(area(a.p,b.p,c.p,temp));
      }
      // In an overhead pose the gradient of the skin weights can rotate
      // the armpit by much more than the final contact projection. The
      // shading reference in that case is the transported normal seen by
      // the vertex shader, not the already stretched face.
      if(orient){
        const {i,r}=u;
        const {x,y,z}=temp.fromBufferAttribute(orient,i).add(linkDelta(links,i,values,1,p));
        before.set(r[0]*x+r[3]*y+r[6]*z,r[1]*x+r[4]*y+r[7]*z,r[2]*x+r[5]*y+r[8]*z);
      }
      before.normalize();after.normalize();
      if(orient){
        const blend=u.free*(1-smoothstep(before.dot(after),.17,.992));
        after.lerp(before,1-blend).normalize();
      }
      axis.crossVectors(before,after).divideScalar(Math.max(1,1+before.dot(after)));
      temp.subVectors(u.p,u.source);
      for(const i of u.ids){
        const k=3*i;
        // Coincident UV copies can have different pressure histories.
        // Write the same solved position against each copy’s own base.
        if(seam){
          data[k]=u.p.x-source[k];data[k+1]=u.p.y-source[k+1];data[k+2]=u.p.z-source[k+2];
        }else{
          data[k]+=temp.x;data[k+1]+=temp.y;data[k+2]+=temp.z;
        }
        axis.toArray(turn.array,k);
      }
    }
    if(reset||dirty){
      turn.needsUpdate=true;
      if(offset)offset.needsUpdate=true;
    }
    return dirty;
  }
  const bones=palette&&palette.map(m=>m.elements);
  return {solve,bindPressure,joinPressure,slide,update(values){
    const {bones:rig,boneInverses}=mesh.skeleton;
    for(let i=0;i<rig.length;i++)
      palette[i].multiplyMatrices(mesh.bindMatrixInverse,rig[i].matrixWorld).multiply(boneInverses[i]).multiply(mesh.bindMatrix);
    solve(bones,null,offset.array,null,values);
  },dispose(){
    g.deleteAttribute('jointTurn');
    if(offset)g.deleteAttribute('jointOffset');
  }};
}
