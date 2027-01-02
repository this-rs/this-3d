import {Vector3,BufferAttribute,BufferGeometry,DoubleSide,DynamicDrawUsage,Mesh,MeshStandardMaterial} from 'three';

export function restCopies(p){
  const roots=new Map();
  const id=new Uint32Array(p.count);
  for(let i=0;i<p.count;i++){
    const key=p.getX(i)+','+p.getY(i)+','+p.getZ(i);
    if(!roots.has(key))roots.set(key,i);
    id[i]=roots.get(key);
  }
  return id;
}

// At rest, the inner sleeve and the side of a long top may lie on the
// very same surface. These copies must separate during elevation. Find
// *opposed* half-edges with identical rest endpoints but different
// material motion. Cuffs, collars and unrelated open boundaries are
// deliberately excluded.
export function splitRims(g,id=restCopies(g.attributes.position)){
  const {position:p,skinIndex:j,skinWeight:w}=g.attributes;
  const edges=new Map(),rims=[],byVertex=new Map();
  function same(a,b){
    for(let k=0;k<4;k++)if(w.getComponent(a,k)!==w.getComponent(b,k)||
      w.getComponent(a,k)&&j.getComponent(a,k)!==j.getComponent(b,k))return false;
    return true;
  }
  function edge(a,b){
    const u=id[a],v=id[b],key=v*p.count+u;
    if(u===v)return;
    const pair=edges.get(key);
    if(!pair){edges.set(u*p.count+v,[a,b]);return;}
    edges.delete(key);
    const [d,c]=pair;
    if(same(a,c)&&same(b,d))return;
    const e={u,v,a,b,c,d,seen:false};
    rims.push(e);
    for(const k of [u,v]){
      if(!byVertex.has(k))byVertex.set(k,[]);
      byVertex.get(k).push(e);
    }
  }
  const f=g.index.array;
  for(let k=0;k<f.length;k+=3){
    edge(f[k],f[k+1]);edge(f[k+1],f[k+2]);edge(f[k+2],f[k]);
  }
  const paths=[];
  function follow(e,u){
    const left=[],right=[];
    while(e&&!e.seen){
      e.seen=true;
      const forward=e.u===u;
      if(!left.length){left.push(forward?e.a:e.d);right.push(forward?e.c:e.b);}
      left.push(forward?e.b:e.c);right.push(forward?e.d:e.a);
      u=forward?e.v:e.u;
      e=byVertex.get(u).find(x=>!x.seen);
    }
    paths.push({left,right});
  }
  for(const [u,list] of byVertex)if(list.length===1&&!list[0].seen)follow(list[0],u);
  for(const e of rims)if(!e.seen)follow(e,e.u);
  return paths;
}

// For a deep armhole, walk around the sleeve tip, along the gusset
// and back down the torso. A short notch only needs a single strip.
export function gussetRows({left,right},deep=left.length>12){
  const rows=[],n=left.length-1,mid=n>>1;
  if(deep){
    for(let j=mid;j>=0;j--)rows.push([left[j],left[n-j]]);
    for(let j=0;j<=mid;j++)rows.push([right[j],right[n-j]]);
  }else{
    for(let j=0;j<=n;j++)rows.push([left[j],right[j]]);
  }
  return rows;
}

// Sample the central textile colour within a triangle instead of
// interpolating between distinct islands in the garment UV atlas.
export function textileSample(g){
  const uv=g.attributes.uv,p=g.attributes.position;
  const f=g.index.array;
  let best=-Infinity,u=0,v=0;
  for(let i=0;i<f.length;i+=3){
    const a=f[i],b=f[i+1],c=f[i+2];
    const z=p.getZ(a)-Math.abs(p.getX(a));
    if(z<=best)continue;
    best=z;
    u=(uv.getX(a)+uv.getX(b)+uv.getX(c))/3;
    v=(uv.getY(a)+uv.getY(b)+uv.getY(c))/3;
  }
  return [u,v];
}

// Close the two sides independently. A strip from matching vertices
// would create a web stretching from the elbow to the waist. Each edge
// follows the solved cloth, including self contacts and inter-layer slip.
export function bindGussets(mesh){
  const g=mesh.geometry;
  if(!g.index||g.morphAttributes.position?.length!==4||!g.attributes.uv)return;
  const paths=splitRims(g);
  if(!paths.length)return;
  const rows=[],indices=[],steps=10,cols=steps+1;
  for(const path of paths){
    const first=rows.length;
    rows.push(...gussetRows(path));
    for(let i=first;i<rows.length-1;i++)for(let j=0;j<steps;j++){
      const a=i*cols+j,b=a+cols;
      indices.push(a,b,a+1,b,b+1,a+1);
    }
  }
  const count=rows.length*cols;
  const out=new BufferGeometry(),coords=new Float32Array(count*3);
  const position=new BufferAttribute(coords,3).setUsage(DynamicDrawUsage);
  out.setAttribute('position',position);
  out.setIndex(indices);
  const [u,v]=textileSample(g),tex=new Float32Array(count*2);
  for(let i=0;i<count;i++){tex[2*i]=u;tex[2*i+1]=v;}
  out.setAttribute('uv',new BufferAttribute(tex,2));
  const fabric=mesh.material;
  const m=new MeshStandardMaterial({color:fabric.color,map:fabric.map,
    roughness:fabric.roughness,side:DoubleSide});
  const insert=new Mesh(out,m);
  insert.name='armhole-gussets';
  insert.frustumCulled=false;
  insert.castShadow=mesh.castShadow;insert.receiveShadow=mesh.receiveShadow;
  mesh.add(insert);
  const a=new Vector3(),b=new Vector3(),na=new Vector3(),nb=new Vector3(),d=new Vector3(),delta=new Vector3();
  return {update(base,offset){
    const knit=g.attributes.knitNormal;
    for(let i=0;i<rows.length;i++){
      const [l,r]=rows[i];
      a.fromArray(base,3*l).add(d.fromArray(offset,3*l));
      b.fromArray(base,3*r).add(d.fromArray(offset,3*r));
      if(knit){
        na.fromBufferAttribute(knit,l);
        nb.fromBufferAttribute(knit,r);
      }
      // Project each end tangent onto the adjoining panel. Bound the
      // bow so deep folds cannot turn the interpolation inside out.
      d.subVectors(b,a);
      const hA=-.78*d.dot(na),hB=.78*d.dot(nb);
      for(let j=0;j<=steps;j++){
        const t=j/steps,q=1-t;
        delta.lerpVectors(a,b,t).addScaledVector(na,t*q*q*hA)
          .addScaledVector(nb,t*t*q*hB).toArray(coords,3*(cols*i+j));
      }
    }
    position.needsUpdate=true;
    out.computeVertexNormals();
    out.boundingSphere=out.boundingBox=null;
  },dispose(){insert.removeFromParent();m.dispose();out.dispose();}};
}
