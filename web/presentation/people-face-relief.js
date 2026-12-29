import {BufferAttribute,Vector3} from 'three';

const refined=new WeakSet();

// Append one sample for each indexed edge. Duplicate UV charts keep their
// own attributes and all open edges stay straight, including the junction
// to the separate head, nostril openings and the inner rim of the lips.
export function refineFace(g){
  const {position,normal,uv,skinIndex,skinWeight}=g.attributes;
  const shapes=g.morphAttributes.position??[];
  if(refined.has(g)||!g.index||!position||!normal||!uv||g.groups.length||
     (shapes.length&&!g.morphTargetsRelative)||!!skinWeight!==!!skinIndex)return false;
  const n=position.count,src=g.index.array;
  const inputs=[...Object.values(g.attributes),...Object.values(g.morphAttributes).flat()];
  if(inputs.some(a=>a.count!==n||a.isInterleavedBufferAttribute))return false;
  const edges=new Map(),ends=[],opposite=[];
  function edge(i,j,k){
    if(i>j){const t=i;i=j;j=t;}
    const key=i*n+j,known=edges.get(key);
    if(known!==undefined){
      opposite[2*known+1]=opposite[2*known+1]===-1?k:-2;
      return n+known;
    }
    const id=ends.length/2;
    edges.set(key,id);
    ends.push(i,j);
    opposite.push(k,-1);
    return n+id;
  }
  const out=[];
  for(let t=0;t<src.length;t+=3){
    const i=src[t],j=src[t+1],k=src[t+2];
    const a=edge(i,j,k),b=edge(j,k,i),c=edge(k,i,j);
    out.push(i,a,c,a,j,b,c,b,k,a,b,c);
  }
  const count=n+edges.size;
  function extend(a,average=true,unit=false){
    const size=a.itemSize;
    const attr=new BufferAttribute(new a.array.constructor(count*size),size,a.normalized);
    attr.array.set(a.array);
    attr.name=a.name;
    if(!average)return attr;
    for(let s=0;s<ends.length;s+=2){
      const i=ends[s],j=ends[s+1],id=n+s/2;
      for(let k=0;k<size;k++)attr.setComponent(id,k,.5*(a.getComponent(i,k)+a.getComponent(j,k)));
      if(unit){
        const v=tmp.fromBufferAttribute(attr,id);
        if(v.lengthSq()<1e-10)v.fromBufferAttribute(a,i);
        v.normalize();
        attr.setXYZ(id,v.x,v.y,v.z);
      }
    }
    return attr;
  }
  const tmp=new Vector3(),attrs={};
  for(const [key,a] of Object.entries(g.attributes)){
    if(key!=='skinIndex'&&key!=='skinWeight')
      attrs[key]=extend(a,true,key==='normal'||key==='_skinpath');
  }
  if(skinIndex){
    const index=attrs.skinIndex=extend(skinIndex,false);
    // A half byte weight must remain representable. Copy all authored
    // influences exactly and merge joints by ID, never by slot number.
    const weight=attrs.skinWeight=new BufferAttribute(new Float32Array(count*4),4);
    for(let i=0;i<n;i++)for(let k=0;k<4;k++)
      weight.setComponent(i,k,skinWeight.getComponent(i,k));
    for(let s=0;s<ends.length;s+=2){
      const id=n+s/2;
      let used=0;
      for(let e=s;e<s+2;e++)for(let k=0;k<4;k++){
        const w=.5*skinWeight.getComponent(ends[e],k);
        if(!w)continue;
        const bone=skinIndex.getComponent(ends[e],k);
        let slot=0;
        while(slot<used&&index.getComponent(id,slot)!==bone)slot++;
        if(slot===4)return false; // Unsupported by the face shader. Leave the input intact.
        if(slot===used)used++;
        index.setComponent(id,slot,bone);
        weight.setComponent(id,slot,weight.getComponent(id,slot)+w);
      }
    }
  }
  const morph={};
  for(const [key,targets] of Object.entries(g.morphAttributes))morph[key]=targets.map(a=>extend(a));
  const a=new Vector3(),b=new Vector3(),c=new Vector3(),d=new Vector3();
  const na=new Vector3(),nb=new Vector3(),ab=new Vector3(),dir=new Vector3(),shift=new Vector3();
  function point(v,i,shape){
    v.fromBufferAttribute(position,i);
    if(shape)v.add(tmp.fromBufferAttribute(shape,i));
  }
  // Transport the normal component of the cubic PN boundary with the
  // two adjacent faces, limiting the sagitta by the smaller altitude.
  // A collapsing fold thus loses its relief instead of turning inside out.
  function frame(s,shape){
    point(a,ends[s],shape);
    point(b,ends[s+1],shape);
    point(c,opposite[s],shape);
    point(d,opposite[s+1],shape);
    ab.subVectors(b,a);
    c.sub(a).cross(ab);
    d.sub(a).cross(ab);
    const altitude=Math.sqrt(Math.min(c.lengthSq(),d.lengthSq())/Math.max(1e-18,ab.lengthSq()));
    dir.subVectors(c,d).normalize();
    return .12*altitude;
  }
  for(let s=0;s<ends.length;s+=2){
    const i=ends[s],j=ends[s+1],id=n+s/2;
    const tangent=attrs.tangent;
    if(tangent){
      const v=tmp.fromBufferAttribute(tangent,id),axis=na.fromBufferAttribute(attrs.normal,id);
      v.addScaledVector(axis,-v.dot(axis)).normalize();
      tangent.setXYZW(id,v.x,v.y,v.z,tangent.getW(i));
    }
    if(opposite[s+1]<0)continue;
    na.fromBufferAttribute(normal,i);
    nb.fromBufferAttribute(normal,j);
    if(na.dot(nb)<.5)continue;
    const bound=frame(s);
    const reverse=dir.dot(na)<0;
    if(reverse)dir.negate();
    const height=(nb.dot(ab)*nb.dot(dir)-na.dot(ab)*na.dot(dir))/8;
    const amount=Math.max(-bound,Math.min(bound,height));
    shift.copy(dir).multiplyScalar(amount);
    tmp.fromBufferAttribute(attrs.position,id).add(shift);
    attrs.position.setXYZ(id,tmp.x,tmp.y,tmp.z);
    for(let m=0;m<shapes.length;m++){
      const moved=frame(s,shapes[m]);
      const target=morph.position[m];
      tmp.fromBufferAttribute(target,id).sub(shift)
        .addScaledVector(dir,(reverse?-1:1)*Math.max(-moved,Math.min(moved,amount)));
      target.setXYZ(id,tmp.x,tmp.y,tmp.z);
    }
  }
  g.setIndex(out);
  for(const [key,a] of Object.entries(attrs))g.setAttribute(key,a);
  g.morphAttributes=morph;
  if(g.boundingBox)g.computeBoundingBox();
  if(g.boundingSphere)g.computeBoundingSphere();
  refined.add(g);
  return true;
}

// Both distance ranges share their vertices, morph weights, attachments
// and skinning. Only the index range changes. Prepare AFTER expression
// normals and lash attachment, which both expect a single surface.
export function faceResolution(g,original,head){
  const fine=g.index.count,coarse=original.count;
  const indices=new g.index.array.constructor(fine+coarse);
  indices.set(g.index.array);
  indices.set(original.array,fine);
  g.setIndex(new BufferAttribute(indices,1));
  g.setDrawRange(0,fine);
  const centre=new Vector3();
  let close=true;
  return (view,height)=>{
    centre.setFromMatrixPosition(head.matrixWorld).applyMatrix4(view.matrixWorldInverse);
    const depth=view.isOrthographicCamera?1:Math.max(-centre.z,.001);
    const pixels=.11*height*view.projectionMatrix.elements[5]/depth;
    // At 100 px for 220 mm, even a 0.25 mm change of curvature
    // displaces the edge by only 0.11 px. Hysteresis covers zoom jitter.
    const next=pixels>(close?82:104);
    if(close===next)return;
    close=next;
    g.setDrawRange(close?0:fine,close?fine:coarse);
  };
}

// A closed upper lid is a continuous tarsal plate, not a mould of
// the iris. Fit a local tangent plane on its *posed* exterior in mm.
// Moving least squares preserves the slope at the edge of each patch.
// Only change sagittal depth, never the closing line or the canthi.
export function fitBlink(g,blink){
  const shift=g.morphAttributes.position?.[blink];
  const {uv,position:p}=g.attributes;
  if(!shift||!uv||!g.morphTargetsRelative||g.morphAttributes.normal)return;
  const samples=[];
  for(let i=0;i<uv.count;i++){
    const u=Math.abs(Math.abs(uv.getX(i)-.5)*1024-147),v=uv.getY(i)*1024;
    if(v<237||v>278||u>60)continue;
    const x=1000*(p.getX(i)+shift.getX(i)),y=1000*(p.getY(i)+shift.getY(i));
    const z=1000*(p.getZ(i)+shift.getZ(i));
    samples.push({i,u,v,x,y,z});
  }
  for(const a of samples){
    const t=Math.max(0,Math.min(1,(a.v-240)/10,(277-a.v)/7,(53-a.u)/19));
    if(!t)continue;
    let sx=0,sy=0,sz=0,sw=0,xx=0,xy=0,yy=0,xz=0,yz=0;
    for(const b of samples){
      const x=b.x-a.x,y=b.y-a.y,z=b.z-a.z;
      const r2=x*x+y*y;
      if(r2>=64||Math.abs(z)>4)continue;
      const w=(1-r2/64)**3;
      sw+=w;sx+=w*x;sy+=w*y;sz+=w*z;
      xx+=w*x*x;xy+=w*x*y;yy+=w*y*y;xz+=w*x*z;yz+=w*y*z;
    }
    const det=xx*yy-xy*xy;
    const dx=sx*yy-sy*xy,dy=sy*xx-sx*xy;
    const norm=sw*det-sx*dx-sy*dy;
    if(norm<1e-6)continue;
    const dz=(sz*det-xz*dx-yz*dy)/norm;
    const delta=Math.max(-.52,Math.min(.52,dz))*t*t*(3-2*t);
    shift.setZ(a.i,shift.getZ(a.i)+.001*delta);
  }
}
