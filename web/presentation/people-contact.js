import {bindGussets} from './people-gusset.js';
import {bindKnit} from './people-knit.js';
import {bindJointPatch} from './people-joint-project.js';
import {layerContacts} from './people-layer-contact.js';
import {selfContact} from './people-self-contact.js';
import {BufferAttribute,DynamicDrawUsage,Matrix4,Vector3} from 'three';

// A material contact pair is the garment vertex and its closest triangle on
// the complete, underlying People surface. Live already chose that triangle
// considering both distance and joint ownership in the generator. A free
// hem cannot acquire an unrelated surface just because two limbs touch.
export function referenceSurface({live,count,contacts}){
  const header=new DataView(live.buffer,live.byteOffset,live.byteLength);
  const start=header.getUint32(0,true)===0x31565450?header.getUint32(4,true):0;
  if(header.getUint32(start+8,true)!==count)throw Error('Wrong People contact model');
  const faces=header.getUint32(start+12,true);
  const startPositions=start+24;
  if(startPositions+12*(count+faces)>live.length)throw Error('Truncated People contact model');
  const positions=new Float32Array(count*3),normals=new Float32Array(count*3),index=new Uint32Array(faces*3);
  for(let i=0;i<positions.length;i++)positions[i]=header.getFloat32(startPositions+4*i,true);
  const a=new Vector3(),b=new Vector3(),c=new Vector3();
  for(let j=0;j<faces;j++){
    const k=startPositions+12*(count+j);
    const u=3*header.getUint32(k,true),v=3*header.getUint32(k+4,true),w=3*header.getUint32(k+8,true);
    index[3*j]=u/3;index[3*j+1]=v/3;index[3*j+2]=w/3;
    a.fromArray(positions,u);
    b.fromArray(positions,v).sub(a).cross(c.fromArray(positions,w).sub(a));
    for(const i of [u,v,w]){
      normals[i]+=b.x;normals[i+1]+=b.y;normals[i+2]+=b.z;
    }
  }
  for(let i=0;i<normals.length;i+=3)a.fromArray(normals,i).normalize().toArray(normals,i);
  return {positions,normals,contacts,index};
}

// Work in the actor's local space, including after a floating origin change.
// Cache the skin matrices once per skeleton and pose, never per vertex.
function palette(mesh){
  const {skeleton}=mesh,matrices=skeleton.bones.map(()=>new Matrix4());
  return {bones:matrices.map(m=>m.elements),update(){
    for(let i=0;i<matrices.length;i++)
      matrices[i].multiplyMatrices(mesh.bindMatrixInverse,skeleton.bones[i].matrixWorld)
        .multiply(skeleton.boneInverses[i]).multiply(mesh.bindMatrix);
  }};
}

// If a material point slides out of its reference triangle, re-acquire
// nearby, similarly oriented skin samples in the current pose. A bounded
// grid search keeps this local even when a wrist crosses the torso.
function neighbours(posed){
  const first=new Int32Array(32768),next=new Int32Array(posed.length/6);
  const cell=.022,inv=1/cell;
  const hash=(x,y,z)=>((x*73856093)^(y*19349663)^(z*83492791))&32767;
  function refresh(points){
    first.fill(-1);
    for(let i=0;i<points.length;i++){
      const v=points[i],j=v*6;
      const key=hash(Math.floor(posed[j]*inv),Math.floor(posed[j+1]*inv),Math.floor(posed[j+2]*inv));
      next[v]=first[key];first[key]=v;
    }
  }
  function plane(x,y,z,nx,ny,nz,out){
    const u=Math.floor(x*inv),v=Math.floor(y*inv),w=Math.floor(z*inv);
    let sum=0,distance=0,ax=0,ay=0,az=0;
    for(let a=u-1;a<=u+1;a++)for(let b=v-1;b<=v+1;b++)for(let c=w-1;c<=w+1;c++){
      for(let id=first[hash(a,b,c)];id>=0;id=next[id]){
        const j=6*id,dx=x-posed[j],dy=y-posed[j+1],dz=z-posed[j+2];
        const d=dx*dx+dy*dy+dz*dz;
        if(d>=cell*cell)continue;
        const i=posed[j+3],k=posed[j+4],l=posed[j+5];
        const align=i*nx+k*ny+l*nz;
        if(align<=.22)continue;
        const q=1-d*inv*inv;
        const weight=q*q*q*q*(align-.22);
        ax+=weight*i;ay+=weight*k;az+=weight*l;
        distance+=weight*(i*dx+k*dy+l*dz);
        sum+=weight;
      }
    }
    out.set(ax,ay,az);
    const length=out.length();
    if(sum<1e-5||length<1e-5)return;
    out.divideScalar(length);
    return distance/length;
  }
  return {refresh,plane};
}

function bindSkin(body,solver,surface,matrices){
  const {positions:p,normals:n,contacts}=surface;
  const {position,skinWeight,skinIndex,liveLink,jointOffset}=body.geometry.attributes;
  const count=solver.count,weights=new Float32Array(count*4),indices=new Uint8Array(count*4);
  const dist=new Float32Array(count).fill(.006**2),match=new Int32Array(count).fill(-1);
  for(let i=0;i<count;i++)for(let j=0;j<4;j++){
    indices[i*4+j]=contacts[i*8+j];
    weights[i*4+j]=contacts[i*8+4+j]/255;
  }
  // Recover the shoulder and elbow arc palette at the matching rendered
  // skin samples, including triangles hidden by the sleeve render mask.
  for(let i=0;i<position.count;i++){
    for(let k=0;k<3;k++){
      const v=liveLink.array[i*4+k],j=3*v;
      if(v>=count)continue;
      const d=(position.getX(i)-p[j])**2+(position.getY(i)-p[j+1])**2+(position.getZ(i)-p[j+2])**2;
      if(d>=dist[v])continue;
      dist[v]=d;match[v]=i;
      for(let m=0;m<4;m++){
        indices[4*v+m]=skinIndex.getComponent(i,m);
        weights[4*v+m]=skinWeight.getComponent(i,m);
      }
    }
  }
  const posed=new Float32Array(count*6),used=new Uint8Array(count);
  const grid=neighbours(posed);
  let points;
  return {posed,used,plane:grid.plane,update(delta){
    points??=Uint16Array.from(used.keys()).filter(i=>used[i]);
    for(let j=0;j<points.length;j++){
      const i=points[j],a=i*3,d=i*8,o=i*6;
      const x=p[a]+delta[d],y=p[a+1]+delta[d+1],z=p[a+2]+delta[d+2];
      const u=n[a]+delta[d+4],v=n[a+1]+delta[d+5],w=n[a+2]+delta[d+6];
      let px=0,py=0,pz=0,nx=0,ny=0,nz=0;
      for(let k=i*4;k<i*4+4;k++){
        const s=weights[k];
        if(!s)continue;
        const m=matrices[indices[k]];
        px+=s*(m[0]*x+m[4]*y+m[8]*z+m[12]);
        py+=s*(m[1]*x+m[5]*y+m[9]*z+m[13]);
        pz+=s*(m[2]*x+m[6]*y+m[10]*z+m[14]);
        nx+=s*(m[0]*u+m[4]*v+m[8]*w);
        ny+=s*(m[1]*u+m[5]*v+m[9]*w);
        nz+=s*(m[2]*u+m[6]*v+m[10]*w);
      }
      // A matched visible skin sample carries the same local correction
      // as the rendered crease. Hidden sleeve samples retain their cage.
      if(jointOffset&&match[i]>=0){
        const k=3*match[i],a=jointOffset.array;
        px+=a[k];py+=a[k+1];pz+=a[k+2];
      }
      posed[o]=px;posed[o+1]=py;posed[o+2]=pz;
      posed[o+3]=nx;posed[o+4]=ny;posed[o+5]=nz;
    }
    grid.refresh(points);
  }};
}

function fabric(mesh,skin,surface,matrices,meshes){
  const g=mesh.geometry,{position,skinWeight,skinIndex,liveLink}=g.attributes;
  const {positions:p,normals:n}=surface,{posed,used}=skin;
  const links=liveLink.array,count=position.count,rest=position.array;
  const indices=new Uint8Array(4*count),weights=new Float32Array(4*count);
  const selected=[],d=new Vector3(),a=new Vector3(),normal=new Vector3();
  const gap=new Float32Array(count),radius2=new Float32Array(count);
  const toile=mesh.material.userData.this.toile,shoe=toile===4;
  for(let i=0;i<count;i++){
    for(let j=0;j<4;j++){
      indices[4*i+j]=skinIndex.getComponent(i,j);
      weights[4*i+j]=skinWeight.getComponent(i,j);
    }
    if(links[4*i]===65535||shoe&&position.getY(i)<.022)continue;
    const r=links[4*i+3],u=(r&255)/255,v=(r>>8)/255;
    d.fromBufferAttribute(position,i);
    normal.set(0,0,0);
    for(let k=0;k<3;k++){
      const at=links[i*4+k]*3,s=k===0?u:k===1?v:1-u-v;
      d.addScaledVector(a.fromArray(p,at),-s);
      normal.addScaledVector(a.fromArray(n,at),s);
    }
    const separation=d.dot(normal.normalize());
    // Limit local contact to nearby panels. Do not snap a distant or folded
    // hem to a tangent plane across the body. Keep ease in loose garments.
    if(d.lengthSq()>.045**2||separation<-.009||d.lengthSq()-separation**2>.017**2)continue;
    for(let k=0;k<3;k++)used[links[i*4+k]]=1;
    selected.push(i);
    radius2[i]=d.lengthSq()+.011**2;
    gap[i]=Math.min(.0014,Math.max(.0006,.25*separation));
  }
  const vertices=Uint32Array.from(selected),data=new Float32Array(count*3);
  const attribute=new BufferAttribute(data,3).setUsage(DynamicDrawUsage);
  g.setAttribute('clothContact',attribute);
  const sums=new Float32Array(data.length),degree=new Float32Array(count).fill(1);
  const faces=g.index.array;
  for(let j=0;j<faces.length;j++)degree[faces[j]]+=2;
  const raw=new Float32Array(data.length),depths=new Float32Array(count);
  // Loose hems without a valid skin plane still collide with the garment.
  const self=shoe?null:selfContact(g),posedCloth=new Float32Array(count*3);
  const joints=shoe?null:bindJointPatch(mesh);
  const gussets=shoe?null:bindGussets(mesh);
  joints?.bindPressure(degree);
  const knit=joints&&bindKnit(mesh,meshes);
  const planes=new Float32Array(count*4);
  const report={material:mesh.material.name,samples:vertices.length,vertices:count,self:self?.report};
  // Both layers share the rib and abdominal expansion. Only the extra
  // garment ease at the armhole changes their relative separation.
  const ease=g.morphAttributes.position;
  const ribs=ease?.[0]?.name==='inspire-ribs'?ease[0].array:null;
  const belly=ribs&&ease[1].array;
  function update(delta){
    const chestWeight=mesh.morphTargetInfluences?.[0]??0,bellyWeight=mesh.morphTargetInfluences?.[1]??0;
    const liftL=mesh.morphTargetInfluences?.[2]??0,liftR=mesh.morphTargetInfluences?.[3]??0;
    let touching=0,peak=0,total=0,remapped=0,separated=0;
    const point=(i,j,k,a,b,c)=>a*posed[i]+b*posed[j]+c*posed[k];
    for(let index=0;index<count;index++){
      const j=4*index,o=3*index,r=links[j+3];
      const a=(r&255)/255,b=(r>>8)/255,c=1-a-b;
      const u=links[j]*6,v=links[j+1]*6,w=links[j+2]*6;
      const du=links[j]*8,dv=links[j+1]*8,dw=links[j+2]*8;
      let x=rest[o],y=rest[o+1],z=rest[o+2];
      if(links[j]!==65535){
        x+=a*delta[du]+b*delta[dv]+c*delta[dw];
        y+=a*delta[du+1]+b*delta[dv+1]+c*delta[dw+1];
        z+=a*delta[du+2]+b*delta[dv+2]+c*delta[dw+2];
      }
      if(ease?.length===4)z+=liftL*ease[2].array[o+2]+liftR*ease[3].array[o+2];
      // Skin checks remain in the common unexpanded chest frame. Distinct
      // garments, however, must use their exact rendered breathing offsets.
      const bx=ribs?chestWeight*ribs[o]+bellyWeight*belly[o]:0;
      const by=ribs?chestWeight*ribs[o+1]+bellyWeight*belly[o+1]:0;
      const bz=ribs?chestWeight*ribs[o+2]+bellyWeight*belly[o+2]:0;
      let dx=0,dy=0,dz=0,ex=0,ey=0,ez=0;
      for(let k=j;k<j+4;k++){
        const s=weights[k];
        if(!s)continue;
        const m=matrices[indices[k]];
        dx+=s*(m[0]*x+m[4]*y+m[8]*z+m[12]);
        dy+=s*(m[1]*x+m[5]*y+m[9]*z+m[13]);
        dz+=s*(m[2]*x+m[6]*y+m[10]*z+m[14]);
        if(bx||by||bz){
          ex+=s*(m[0]*bx+m[4]*by+m[8]*bz);
          ey+=s*(m[1]*bx+m[5]*by+m[9]*bz);
          ez+=s*(m[2]*bx+m[6]*by+m[10]*bz);
        }
      }
      posedCloth[o]=dx+ex;posedCloth[o+1]=dy+ey;posedCloth[o+2]=dz+ez;
      if(!radius2[index])continue;
      dx-=point(u,v,w,a,b,c);dy-=point(u+1,v+1,w+1,a,b,c);dz-=point(u+2,v+2,w+2,a,b,c);
      let nx=point(u+3,v+3,w+3,a,b,c),ny=point(u+4,v+4,w+4,a,b,c),nz=point(u+5,v+5,w+5,a,b,c);
      const inv=1/Math.sqrt(Math.max(1e-10,nx*nx+ny*ny+nz*nz));
      nx*=inv;ny*=inv;nz*=inv;
      let distance=dx*nx+dy*ny+dz*nz;
      const d2=dx*dx+dy*dy+dz*dz;
      if(distance<gap[index]&&(d2>radius2[index]||distance<-.007)){
        const near=skin.plane(dx+point(u,v,w,a,b,c),dy+point(u+1,v+1,w+1,a,b,c),
          dz+point(u+2,v+2,w+2,a,b,c),nx,ny,nz,normal);
        if(near!==undefined){
          remapped++;
          nx=normal.x;ny=normal.y;nz=normal.z;
          distance=near;
        }else if(d2>radius2[index]){
          // No corresponding local skin patch within the search radius.
          distance=gap[index];separated++;
        }
      }
      planes[j]=nx;planes[j+1]=ny;planes[j+2]=nz;planes[j+3]=distance-gap[index];
      const depth=Math.max(0,gap[index]-distance);
      // A one-sided correction has no tangential spring. Cap displacement
      // at a lost material correspondence instead of pulling a spike.
      depths[index]=depth;
      const offset=depth>0?Math.min(.005,depth):0;
      raw[o]=nx*offset;raw[o+1]=ny*offset;raw[o+2]=nz*offset;
      if(depth>0){touching++;peak=Math.max(peak,depth);total+=depth;}
    }
    report.remapped=remapped;report.separated=separated;
    report.touching=touching;report.peakBeforeM=peak;report.sumBeforeM=total;
    data.fill(0);
    if(touching){
      // Spread pressure through one-ring fabric neighbours. Constrain the
      // normal component a second time after smoothing.
      sums.set(raw);
      for(let j=0;j<faces.length;j+=3){
        const i=3*faces[j],k=3*faces[j+1],l=3*faces[j+2];
        for(let t=0;t<3;t++){
          sums[i+t]+=raw[k+t]+raw[l+t];sums[k+t]+=raw[i+t]+raw[l+t];sums[l+t]+=raw[i+t]+raw[k+t];
        }
      }
      joints?.joinPressure(sums,raw);
      for(let i=0;i<count;i++){
        const j=3*i;
        const x=raw[j],y=raw[j+1],z=raw[j+2],len2=x*x+y*y+z*z;
        const k=1/degree[i];
        const sx=k*sums[j],sy=k*sums[j+1],sz=k*sums[j+2];
        const dot=sx*x+sy*y+sz*z;
        // Favour the local membrane over full projection at abrupt
        // changes of normal and in deep folds.
        const back=len2>1e-16?Math.max(0,1-dot/len2)*.62:0;
        data[j]=sx+back*x;data[j+1]=sy+back*y;data[j+2]=sz+back*z;
      }
    }
    knit?.ease?.(matrices,planes,data);
    self?.solve(posedCloth,data,raw,true);
    if(joints?.solve(matrices,posedCloth,data,planes))self.adjust(posedCloth,data);
    // Slack available to the inter-layer pass, after skin and self contact.
    for(let k=0;k<vertices.length;k++){
      const i=vertices[k],j=i*3,p=i*4;
      planes[p+3]=Math.max(0,planes[p+3]+data[j]*planes[p]+data[j+1]*planes[p+1]+data[j+2]*planes[p+2]);
    }
  }
  function finish(){
    self?.finish();
    let residual=0,worst=0,unresolved=0;
    if(report.touching)for(let k=0;k<vertices.length;k++){
      const i=vertices[k],j=i*3;
      if(!depths[i])continue;
      const x=raw[j],y=raw[j+1],z=raw[j+2],len2=x*x+y*y+z*z;
      const projected=len2>1e-16?(data[j]*x+data[j+1]*y+data[j+2]*z)/Math.sqrt(len2):0;
      const remaining=Math.max(0,depths[i]-projected);
      if(remaining>.0001)unresolved++;
      residual+=remaining;
      worst=Math.max(worst,remaining);
    }
    knit?.update(posedCloth,data,matrices);
    gussets?.update(posedCloth,data);
    attribute.needsUpdate=true;
    report.unresolved=unresolved;report.peakAfterM=worst;report.sumAfterM=residual;
  }
  return {update,finish,report,geometry:g,self,toile,posedCloth,data,planes,joints,dispose(){knit?.dispose();gussets?.dispose();joints?.dispose();g.deleteAttribute('clothContact');}};
}

export function bindContacts(meshes,solver,reference){
  if(!solver.contacts.length)return;
  const body=meshes.find(m=>m.material.name==='body');
  if(!body)return;
  const surface=reference??referenceSurface(solver),rigs=new Map();
  function bones(mesh){
    if(!rigs.has(mesh.skeleton))rigs.set(mesh.skeleton,palette(mesh));
    return rigs.get(mesh.skeleton).bones;
  }
  const skin=bindSkin(body,solver,surface,bones(body));
  const layers=meshes.filter(m=>m!==body&&m.material.userData.this?.toile!=null)
    .map(m=>fabric(m,skin,surface,bones(m),meshes));
  const interactions=layerContacts(layers),reports=layers.map(l=>l.report);
  reports.pairs=interactions.reports;
  return {reports,update(values){
    for(const rig of rigs.values())rig.update();
    skin.update(values);
    for(const layer of layers)layer.update(values);
    interactions.update();
    for(const layer of layers)layer.finish();
  },dispose(){for(const layer of layers)layer.dispose();}};
}
