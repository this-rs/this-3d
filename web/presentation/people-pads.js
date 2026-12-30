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

// Mixed skinning at a new vertex must still sum to 255. Round cumulative
// weights so the last emitted slot absorbs the residual.
function midpointWeights(indices,weights,a,b){
  const merged=new Map();
  for(const i of [a,b])for(let k=0;k<4;k++){
    const bone=indices.getComponent(i,k),w=weights.getComponent(i,k);
    if(w)merged.set(bone,(merged.get(bone)??0)+w);
  }
  const slots=[...merged].sort((a,b)=>b[1]-a[1]||a[0]-b[0]).slice(0,4);
  const total=slots.reduce((s,[,w])=>s+w,0);
  let sum=0;
  return slots.map(([id,w])=>{
    const prev=Math.round(255*sum/total);
    sum+=w;
    return [id,(Math.round(255*sum/total)-prev)/255];
  });
}

function fair(position,normal,skinIndex,skinWeight,index,weld,eligible,distal,pass){
  const n=position.count;
  // Filter high-frequency variation in the signed normal displacement.
  // Chords of a sphere are orthogonal to the sum of endpoint normals.
  // Relax that residual along the authored normal, with a small inward
  // bias to offset the arc added by the subsequent midpoint pass. The
  // two passes together can move a source vertex by at most 0.509 mm.
  const vertices=new Map();
  for(let i=0;i<n;i++)if(eligible[i]){
    const id=weld[i];
    if(skinWeight.getX(i)<.71)continue;
    if(!vertices.has(id))vertices.set(id,{base:new Vector3().fromBufferAttribute(position,i),
      n:new Vector3().fromBufferAttribute(normal,i).normalize(),ids:[],ring:new Set(),delta:0,
      bend:distal[skinIndex.getX(i)] ? .099 : .045,limit:pass ? .000102 : .000407});
    vertices.get(id).ids.push(i);
  }
  for(const u of vertices.values())u.p=u.base.clone();
  function pair(i,j){
    if(!eligible[i]||!eligible[j]||weld[i]===weld[j])return;
    if(skinIndex.getX(i)!==skinIndex.getX(j))return;
    const a=vertices.get(weld[i]),b=vertices.get(weld[j]);
    if(!a||!b)return;
    a.ring.add(b);b.ring.add(a);
    const limit=.24*a.base.distanceTo(b.base);
    a.limit=Math.min(a.limit,limit);b.limit=Math.min(b.limit,limit);
  }
  for(let t=0;t<index.count;t+=3){
    const i=index.getX(t),j=index.getX(t+1),k=index.getX(t+2);
    pair(i,j);pair(j,k);pair(k,i);
  }
  const delta=new Vector3();
  for(let iter=0;iter<(pass?2:4);iter++){
    for(const a of vertices.values()){
      if(a.ring.size<4)continue;
      let amount=0,weight=0;
      for(const b of a.ring){
        delta.subVectors(b.p,a.p);
        const w=1/Math.max(.0005,delta.length());
        amount+=w*(delta.dot(a.n)*(.5+a.bend)+delta.dot(b.n)*(.5-a.bend));weight+=w;
      }
      a.delta=Math.max(-a.limit,Math.min(a.limit,a.delta+(pass ? .35 : .68)*amount/weight));
    }
    for(const a of vertices.values())a.p.copy(a.base).addScaledVector(a.n,a.delta);
  }
  // Preserve the signed area of every affected input face, including
  // triangles straddling a flexion crease. Reduce a welded correction
  // together on both sides of any UV split.
  const smoothed=position.clone();
  const changed=[];
  const scratch=new Vector3(),u=new Vector3(),z=new Vector3();
  function cross(attr,i,j,k,out){
    scratch.fromBufferAttribute(attr,i);
    return out.crossVectors(u.fromBufferAttribute(attr,j).sub(scratch),z.fromBufferAttribute(attr,k).sub(scratch));
  }
  for(let t=0;t<index.count;t+=3){
    const i=index.getX(t),j=index.getX(t+1),k=index.getX(t+2);
    if(!(eligible[i]||eligible[j]||eligible[k]))continue;
    const ref=cross(position,i,j,k,new Vector3());
    if(ref.lengthSq()>1e-24)changed.push({i,j,k,ref});
  }
  const touched=new Set();
  for(let retry=0;retry<9;retry++){
    for(const a of vertices.values())for(const i of a.ids)smoothed.setXYZ(i,a.p.x,a.p.y,a.p.z);
    touched.clear();
    for(const {i,j,k,ref} of changed){
      const ratio=cross(smoothed,i,j,k,delta).dot(ref)/ref.lengthSq();
      if(ratio>=.72&&ratio<=1.36)continue;
      for(const id of [i,j,k])if(eligible[id]&&vertices.has(weld[id]))touched.add(vertices.get(weld[id]));
    }
    if(!touched.size)break;
    if(retry===8)return position;
    for(const a of touched)a.p.lerp(a.base,retry<6 ? .5 : 1);
  }
  return smoothed;
}

// Refine only edges firmly bound to a single phalanx. Split both
// neighbouring faces on that same edge, including the transition band.
function refine(mesh,links,pass){
  const g=mesh.geometry,{attributes:attr,index}=g;
  const {position,normal,skinIndex,skinWeight,digitChart}=attr;
  if(!digitChart||!index||g.groups.length)return links;
  const n=position.count,cut=new Map(),edges=[],faces=[];
  const finger=mesh.skeleton.bones.map(b=>/Hand(Thumb|Index|Middle|Ring|Pinky)[123]$/.test(b.name));
  const distal=mesh.skeleton.bones.map(b=>b.name.endsWith('3'));
  const eligible=new Uint8Array(n);
  // A UV split must either refine both sides identically or leave both
  // untouched. Keep a hard seam coarse if normals or cage links disagree.
  const twins=new Map(),blocked=new Set(),weld=new Uint32Array(n);
  for(let i=0;i<n;i++)if(finger[skinIndex.getX(i)]){
    const key=position.getX(i)+','+position.getY(i)+','+position.getZ(i);
    const j=twins.get(key);
    weld[i]=j??i;
    if(j===undefined)twins.set(key,i);
    else{
      for(let k=0;k<4;k++)if(links[i*4+k]!==links[j*4+k]||
          skinIndex.getComponent(i,k)!==skinIndex.getComponent(j,k)||skinWeight.getComponent(i,k)!==skinWeight.getComponent(j,k)||
          k<3&&normal.getComponent(i,k)!==normal.getComponent(j,k))blocked.add(key);
    }
    if(skinWeight.getX(i)>(distal[skinIndex.getX(i)] ? .89 : .62)&&links[i*4]!==65535)eligible[i]=1;
  }
  if(blocked.size)for(let i=0;i<n;i++)if(eligible[i]&&
      blocked.has(position.getX(i)+','+position.getY(i)+','+position.getZ(i)))eligible[i]=0;
  const smoothed=fair(position,normal,skinIndex,skinWeight,index,weld,eligible,distal,pass);
  const a=new Vector3(),b=new Vector3(),na=new Vector3(),nb=new Vector3(),d=new Vector3();
  const midpoints=new Map();
  function split(i,j){
    if(!(eligible[i]&&eligible[j])||skinIndex.getX(i)!==skinIndex.getX(j))return -1;
    const key=Math.min(i,j)*n+Math.max(i,j);
    if(cut.has(key))return cut.get(key);
    a.fromBufferAttribute(smoothed,i);b.fromBufferAttribute(smoothed,j);
    na.fromBufferAttribute(normal,i);nb.fromBufferAttribute(normal,j);
    d.subVectors(b,a);
    const terminal=distal[skinIndex.getX(i)];
    if(pass&&(!terminal||d.lengthSq()<1.25e-6||na.dot(nb)>.959))return -1;
    if(!pass&&(d.lengthSq()<1e-6||na.dot(nb)>(terminal ? .985 : .91)))return -1;
    // Sagitta of the local circular arc. Projecting the chord on both
    // endpoint normals preserves the sign in a concave skin fold.
    // Unbound meshes use a single conservative pass as there is no
    // bind frame to validate a more pronounced correction against.
    const cos=Math.sqrt(Math.max(.25,(1+na.dot(nb))*.5));
    const limit=mesh.skeleton.boneInverses?Math.min(pass ? .00032 : .00071,.132*d.length()):.00034;
    const delta=na.clone().add(nb).normalize().multiplyScalar((d.dot(nb)-d.dot(na))/(4*cos*(1+cos)))
      .clampLength(0,limit);
    const m=n+edges.length;
    const pair=Math.min(weld[i],weld[j])*n+Math.max(weld[i],weld[j]);
    if(!midpoints.has(pair)){
      const flat=a.clone().lerp(b,.5);
      midpoints.set(pair,{flat,mid:flat.clone().add(delta)});
    }
    const point=midpoints.get(pair);
    edges.push({i,j,mid:point.mid,point,weights:midpointWeights(skinIndex,skinWeight,i,j)});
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
    return i<n?out.fromBufferAttribute(smoothed,i):out.copy(edges[i-n].mid);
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
    arr.set(src===position?smoothed.array:src.array);
    const dst=new BufferAttribute(arr,k,src.normalized);
    dst.name=src.name;
    for(const [e,{i,j,mid}] of edges.entries()){
      const m=n+e;
      if(src===position)mid.toArray(arr,m*k);
      else if(src===normal)a.fromBufferAttribute(src,i).add(b.fromBufferAttribute(src,j)).normalize().toArray(arr,m*k);
      else if(src===skinIndex||src===skinWeight){
        for(const [slot,[id,w]] of edges[e].weights.entries())dst.setComponent(m,slot,src===skinIndex?id:w);
      }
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

export function refinePads(mesh,links){
  const first=refine(mesh,links,false);
  return first===links||!mesh.skeleton.boneInverses?first:refine(mesh,first,true);
}
