import {BufferAttribute,Vector3} from 'three';

// One conforming pass in the bind pose. Only split original edges, so a
// new sample always has exactly two original tissue links, even at seams.
export function refineBody(g){
  const {position,normal,uv,skinWeight,skinIndex,_live}=g.attributes;
  if(!g.index||!position||!normal||!uv||!skinWeight||!skinIndex||!_live||
    g.hasAttribute('_live2')||g.groups.length||Object.keys(g.morphAttributes).length||
    Object.keys(g.attributes).length!==6)return false;
  const n=position.count,src=g.index.array;
  const edges=new Map(),ends=[],out=[];
  const a=new Vector3(),b=new Vector3(),na=new Vector3(),nb=new Vector3();
  function split(i,j){
    if(i>j){const t=i;i=j;j=t;}
    a.fromBufferAttribute(position,i);
    b.fromBufferAttribute(position,j);
    if(a.distanceToSquared(b)<=.017**2)return -1;
    const key=i*n+j,known=edges.get(key);
    if(known!==undefined)return known;
    const mid=n+ends.length/2;
    edges.set(key,mid);
    ends.push(i,j);
    return mid;
  }
  // With two cut edges, connect the longer edge's midpoint to the
  // opposite corner. This is the shorter diagonal of the remaining quad.
  function fan(i,j,k,ij,jk){
    if(jk<0){
      out.push(i,ij,k,ij,j,k);
      return;
    }
    out.push(ij,j,jk);
    const x=a.fromBufferAttribute(position,i),y=b.fromBufferAttribute(position,j);
    const z=na.fromBufferAttribute(position,k);
    if(x.distanceToSquared(y)>y.distanceToSquared(z))out.push(i,ij,k,ij,jk,k);
    else out.push(i,ij,jk,i,jk,k);
  }
  for(let t=0;t<src.length;t+=3){
    const i=src[t],j=src[t+1],k=src[t+2];
    const ij=split(i,j),jk=split(j,k),ki=split(k,i);
    if(ij>=0&&jk>=0&&ki>=0)out.push(i,ij,ki,ij,j,jk,ki,jk,k,ij,jk,ki);
    else if(ij>=0&&ki<0)fan(i,j,k,ij,jk);
    else if(jk>=0&&ij<0)fan(j,k,i,jk,ki);
    else if(ki>=0&&jk<0)fan(k,i,j,ki,ij);
    else out.push(i,j,k);
  }
  if(!ends.length)return false;
  const count=n+ends.length/2;
  function extend(src,Type=Float32Array){
    const dst=new BufferAttribute(new Type(count*src.itemSize),src.itemSize);
    if(!src.normalized&&!src.isInterleavedBufferAttribute)dst.array.set(src.array);
    else for(let i=0;i<n;i++)for(let k=0;k<src.itemSize;k++)dst.setComponent(i,k,src.getComponent(i,k));
    return dst;
  }
  const p=extend(position),norm=extend(normal),tex=extend(uv);
  const bones=extend(skinIndex,Uint16Array),weights=extend(skinWeight);
  const first=extend(_live,Uint16Array),second=extend(_live,Uint16Array);
  const edge=new Vector3(),mid=new Vector3(),sum=new Vector3(),control=new Vector3();
  const ids=new Uint16Array(8),values=new Float64Array(8);
  let extra;
  function influence(i,offset){
    for(let k=0;k<4;k++){
      const id=skinIndex.getComponent(i,k),w=skinWeight.getComponent(i,k);
      if(!w)continue;
      let slot=0;
      while(slot<offset&&ids[slot]!==id)slot++;
      if(slot===offset){ids[offset]=id;values[offset++]=0;}
      values[slot]+=w;
    }
    return offset;
  }
  for(let l=n;l<count;l++){
    const i=ends[2*(l-n)],j=ends[2*(l-n)+1];
    a.fromBufferAttribute(position,i);
    b.fromBufferAttribute(position,j);
    na.fromBufferAttribute(normal,i);
    nb.fromBufferAttribute(normal,j);
    edge.subVectors(b,a);
    mid.lerpVectors(a,b,.5);
    sum.addVectors(na,nb);
    // Cubic PN boundary at u=.5 and its quadratic normal. The two
    // tangent planes determine this curve without a third vertex or UV.
    if(na.dot(nb)>.5){
      mid.addScaledVector(na,-edge.dot(na)/8).addScaledVector(nb,edge.dot(nb)/8);
      control.copy(sum).addScaledVector(edge,-2*sum.dot(edge)/edge.lengthSq()).normalize();
      sum.addScaledVector(control,2);
    }
    if(sum.lengthSq()<1e-10)sum.copy(na);
    sum.normalize();
    p.setXYZ(l,mid.x,mid.y,mid.z);
    norm.setXYZ(l,sum.x,sum.y,sum.z);
    tex.setXY(l,(uv.getX(i)+uv.getX(j))*.5,(uv.getY(i)+uv.getY(j))*.5);
    first.copyAt(l,first,i);
    second.copyAt(l,second,j);
    const size=influence(j,influence(i,0));
    let full=0,main=0;
    for(let k=0;k<size;k++){
      const id=ids[k],w=values[k];
      let r=k;
      while(r&&(w>values[r-1]||(w===values[r-1]&&id<ids[r-1]))){
        ids[r]=ids[r-1];values[r]=values[r-1];r--;
      }
      ids[r]=id;values[r]=w;
      full+=w;
    }
    for(let k=0;k<Math.min(4,size);k++)main+=values[k];
    for(let k=0;k<Math.min(4,size);k++){
      bones.setComponent(l,k,ids[k]);
      weights.setComponent(l,k,values[k]/main);
    }
    // Rare edges span five or more joints. The spare weights are <1,
    // so one float holds the bone number plus its fractional share.
    if(size>4){
      extra??=new BufferAttribute(new Float32Array(count*4),4);
      for(let k=4;k<size;k++)extra.setComponent(l,k-4,ids[k]+values[k]/full);
    }
  }
  g.setIndex(out);
  g.setAttribute('position',p);
  g.setAttribute('normal',norm);
  g.setAttribute('uv',tex);
  g.setAttribute('skinWeight',weights);
  g.setAttribute('skinIndex',bones);
  g.setAttribute('_live',first);
  g.setAttribute('_live2',second);
  if(extra)g.setAttribute('extraBones',extra);
  if(g.boundingBox)g.computeBoundingBox();
  if(g.boundingSphere)g.computeBoundingSphere();
  return true;
}
