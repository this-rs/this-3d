import {BufferAttribute,Vector3} from 'three';

// A midpoint can span two material triangles on the tissue cage.
// Project their average onto the three most influential columns and
// quantise once. The two stored weights must leave a nonnegative third.
function midpointLink(links,a,b,out){
  const weights=new Map();
  for(const i of [a*4,b*4]){
    const x=links[i+3]&255,y=links[i+3]>>8;
    for(const [k,w] of [x,y,255-x-y].entries()){
      const id=links[i+k];
      weights.set(id,(weights.get(id)??0)+w);
    }
  }
  const [[u,x],[v,y]=[u,0],[w,z]=[u,0]]=[...weights].sort((a,b)=>b[1]-a[1]||a[0]-b[0]);
  const s=255/(x+y+z),f=Math.round(x*s);
  out.set([u,v,w,f+256*Math.min(255-f,Math.round(y*s))]);
}

// Refine only edges firmly bound to the same terminal phalanx. Split
// neighbouring faces on that same edge to avoid cracks. A cubic Hermite
// midpoint rounds the silhouette without translating the original pad,
// moving any hinge or changing the resolution of the rest of the body.
export function refinePads(mesh,links){
  const g=mesh.geometry,{attributes:attr,index}=g;
  const {position,normal,skinIndex,skinWeight,digitChart}=attr;
  if(!digitChart||!index||g.groups.length)return links;
  const n=position.count,cut=new Map(),edges=[],faces=[];
  const tip=mesh.skeleton.bones.map(b=>/Hand(Thumb|Index|Middle|Ring|Pinky)3$/.test(b.name));
  const eligible=new Uint8Array(n);
  // A UV split must either refine both sides identically or leave both
  // untouched. Keep a hard seam coarse if normals or cage links disagree.
  const twins=new Map(),blocked=new Set(),weld=new Uint32Array(n);
  for(let i=0;i<n;i++)if(tip[skinIndex.getX(i)]){
    const key=position.getX(i)+','+position.getY(i)+','+position.getZ(i);
    const j=twins.get(key);
    weld[i]=j??i;
    if(j===undefined)twins.set(key,i);
    else{
      for(let k=0;k<4;k++)if(links[i*4+k]!==links[j*4+k]||
          skinIndex.getX(i)!==skinIndex.getX(j)||skinWeight.getX(i)!==skinWeight.getX(j)||
          k<3&&normal.getComponent(i,k)!==normal.getComponent(j,k))blocked.add(key);
    }
    if(skinWeight.getX(i)===1&&links[i*4]!==65535)eligible[i]=1;
  }
  if(blocked.size)for(let i=0;i<n;i++)if(eligible[i]&&
      blocked.has(position.getX(i)+','+position.getY(i)+','+position.getZ(i)))eligible[i]=0;
  const a=new Vector3(),b=new Vector3(),na=new Vector3(),nb=new Vector3(),d=new Vector3();
  const midpoints=new Map();
  function split(i,j){
    if(!(eligible[i]&&eligible[j])||skinIndex.getX(i)!==skinIndex.getX(j))return -1;
    const key=Math.min(i,j)*n+Math.max(i,j);
    if(cut.has(key))return cut.get(key);
    a.fromBufferAttribute(position,i);b.fromBufferAttribute(position,j);
    na.fromBufferAttribute(normal,i);nb.fromBufferAttribute(normal,j);
    d.subVectors(b,a);
    if(d.lengthSq()<1e-6||na.dot(nb)>.984)return -1;
    // Limit expansion on thin sections and near sharp UV cuts.
    const delta=na.clone().multiplyScalar(-d.dot(na)).addScaledVector(nb,d.dot(nb))
      .multiplyScalar(.125).clampLength(0,Math.min(.00034,.096*d.length()));
    const m=n+edges.length;
    const pair=Math.min(weld[i],weld[j])*n+Math.max(weld[i],weld[j]);
    if(!midpoints.has(pair)){
      const flat=a.clone().lerp(b,.5);
      midpoints.set(pair,{flat,mid:flat.clone().add(delta)});
    }
    const point=midpoints.get(pair);
    edges.push({i,j,mid:point.mid,point});
    cut.set(key,m);
    return m;
  }
  function two(i,j,k,u,v){
    faces.push(i,u,v,u,j,k,u,k,v);
  }
  for(let t=0;t<index.count;t+=3){
    const i=index.getX(t),j=index.getX(t+1),k=index.getX(t+2);
    const u=split(i,j),v=split(j,k),w=split(k,i);
    if(u>=0&&v>=0&&w>=0)faces.push(i,u,w,u,j,v,w,v,k,u,v,w);
    else if(u>=0&&w>=0)two(i,j,k,u,w);
    else if(v>=0&&u>=0)two(j,k,i,v,u);
    else if(w>=0&&v>=0)two(k,i,j,w,v);
    else if(u>=0)faces.push(i,u,k,u,j,k);
    else if(v>=0)faces.push(j,v,i,v,k,i);
    else if(w>=0)faces.push(k,w,j,w,i,j);
    else faces.push(i,j,k);
  }
  if(!edges.length)return links;
  // Check the orientation against the original face, including thin
  // transition triangles. If any fold back, retain the native mesh.
  const parent=new Vector3(),child=new Vector3(),tipPoint=new Vector3();
  function point(i,out){
    return i<n?out.fromBufferAttribute(position,i):out.copy(edges[i-n].mid);
  }
  function area(i,j,k,out){
    point(i,a);point(j,b);point(k,tipPoint);
    return out.crossVectors(b.sub(a),tipPoint.sub(a));
  }
  const patches=[];
  let f=0;
  const divided=(x,y)=>Number(cut.has(Math.min(x,y)*n+Math.max(x,y)));
  for(let t=0;t<index.count;t+=3){
    const i=index.getX(t),j=index.getX(t+1),k=index.getX(t+2);
    if(i===faces[f]&&j===faces[f+1]&&k===faces[f+2]){f+=3;continue;}
    const end=f+3*(1+divided(i,j)+divided(j,k)+divided(k,i));
    area(i,j,k,parent);
    for(;f<end;f+=3)patches.push({offset:f,ref:parent.clone()});
  }
  // Each split child has at least a quarter of its parent's projected
  // area at zero curvature. Back off locally, propagating to both sides
  // of a split instead of taking an inverted face as the new rest pose.
  const relax=new Set();
  for(let pass=0;pass<=16;pass++){
    relax.clear();
    for(const {offset:f,ref} of patches){
      if(area(faces[f],faces[f+1],faces[f+2],child).dot(ref)>.12*ref.lengthSq())continue;
      for(let j=f;j<f+3;j++)if(faces[j]>=n)relax.add(edges[faces[j]-n].point);
    }
    if(!relax.size)break;
    if(pass===16)return links;
    for(const {mid,flat} of relax)mid.lerp(flat,pass>=12?1:.5);
  }
  const size=n+edges.length;
  const result=new Uint16Array(size*4);
  result.set(links);
  for(const [e,{i,j}] of edges.entries())midpointLink(links,i,j,result.subarray(4*(n+e)));
  function expand(src){
    const k=src.itemSize,arr=new src.array.constructor(size*k);
    arr.set(src.array);
    const dst=new BufferAttribute(arr,k,src.normalized);
    dst.name=src.name;
    for(const [e,{i,j,mid}] of edges.entries()){
      const m=n+e;
      if(src===position)mid.toArray(arr,m*k);
      else if(src===normal)a.fromBufferAttribute(src,i).add(b.fromBufferAttribute(src,j)).normalize().toArray(arr,m*k);
      else if(src===skinIndex||src===skinWeight)arr.set(arr.subarray(i*k,i*k+k),m*k);
      else for(let h=0;h<k;h++)dst.setComponent(m,h,.5*(src.getComponent(i,h)+src.getComponent(j,h)));
    }
    return dst;
  }
  const attributes=Object.entries(attr).map(([name,src])=>[name,expand(src)]);
  for(const [name,src] of Object.entries(g.morphAttributes))g.morphAttributes[name]=src.map(expand);
  for(const [name,buf] of attributes)g.setAttribute(name,buf);
  g.setIndex(faces);
  g.boundingBox=null;g.boundingSphere=null;
  return result;
}
