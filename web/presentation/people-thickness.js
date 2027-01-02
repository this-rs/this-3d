const limit=.020; // bind-pose metres

// Weld positions only for topology. UV and hard-normal splits are not holes.
// Keep real boundaries opaque and never connect two independent sheets.
function surface(points,index,{Triangle,Vector3}){
  const count=points.length,ids=new Map(),edges=new Set(),faces=[];
  const parent=points.map(({x,y,z},i)=>{
    // Fast numeric bucket for common positions. Resolve collisions exactly.
    let key=x+31*y+997*z;
    if(ids.has(key)&&!points[ids.get(key)].equals(points[i]))key=x+','+y+','+z;
    if(!ids.has(key))ids.set(key,i);
    return ids.get(key);
  });
  const weld=parent.slice();
  function root(i){
    while(parent[i]!==i)i=parent[i]=parent[parent[i]];
    return i;
  }
  function edge(a,b){
    parent[root(a)]=root(b);
    if(!edges.delete(b*count+a))edges.add(a*count+b);
  }
  for(let t=0;t+2<(index?.count??count);t+=3){
    const i=weld[index?index.getX(t):t],j=weld[index?index.getX(t+1):t+1],k=weld[index?index.getX(t+2):t+2];
    const a=points[i],b=points[j],c=points[k];
    if(!a||!b||!c)continue;
    const normal=Triangle.getNormal(a,b,c,new Vector3());
    if(!(normal.lengthSq()>.5))continue;
    edge(i,j);edge(j,k);edge(k,i);
    faces.push({i,j,k,a,b,c,normal});
  }
  const boundary=new Uint8Array(count);
  for(const key of edges)boundary[Math.floor(key/count)]=boundary[key%count]=1;
  return {faces,boundary,weld,component:parent.map((_,i)=>root(i))};
}

// Temporary midpoint BVH. Split in place so the cone rays share one index.
function hierarchy(faces,start,end,three){
  const {Box3,Vector3}=three;
  const box=new Box3();
  for(let t=start;t<end;t++){
    const {a,b,c}=faces[t];
    box.expandByPoint(a).expandByPoint(b).expandByPoint(c);
  }
  if(end-start<=8)return {box,start,end};
  const {x,y,z}=box.getSize(new Vector3());
  const axis=x>=y&&x>=z?0:y>=z?1:2;
  const pivot=1.5*(box.min.getComponent(axis)+box.max.getComponent(axis));
  let mid=start;
  for(let t=start;t<end;t++){
    const f=faces[t];
    const centre3=axis===0?f.a.x+f.b.x+f.c.x:axis===1?f.a.y+f.b.y+f.c.y:f.a.z+f.b.z+f.c.z;
    if(centre3<pivot){
      faces[t]=faces[mid];faces[mid++]=f;
    }
  }
  if(mid===start||mid===end)mid=(start+end)>>1;
  return {box,left:hierarchy(faces,start,mid,three),right:hierarchy(faces,mid,end,three)};
}

/**
 * Bake once per geometry before skinning. XYZ is the object-space outward
 * normal on the other side, W the path length in mm. Opaque samples use
 * the inverse local normal (safe to normalize) and the 20 mm cutoff.
 */
export function skinThickness(geometry,three){
  const {Ray,Vector3}=three;
  const {position,normal}=geometry.attributes;
  const count=position?.count??0,result=new Float32Array(count*4);
  const points=Array.from({length:count},(_,i)=>new Vector3().fromBufferAttribute(position,i));
  const {faces,boundary,weld,component}=surface(points,geometry.index,three);
  const tree=hierarchy(faces,0,faces.length,three);
  const ray=new Ray(),hit=new Vector3(),inward=new Vector3(),u=new Vector3(),v=new Vector3(),sum=new Vector3();
  let nearest,distance;
  function visit(node){
    if(!node.box.containsPoint(ray.origin)&&
       (!ray.intersectBox(node.box,hit)||hit.distanceToSquared(ray.origin)>distance*distance))return;
    if(node.left){
      visit(node.left);visit(node.right);
      return;
    }
    for(let t=node.start;t<node.end;t++){
      const f=faces[t];
      if(!ray.intersectTriangle(f.a,f.b,f.c,false,hit))continue;
      const d=hit.distanceTo(ray.origin);
      if(d>1e-6&&d<distance){
        nearest=f;distance=d;
      }
    }
  }
  function exit(i,tangent,slope){
    ray.direction.copy(inward).addScaledVector(tangent,slope).normalize();
    nearest=null;distance=limit;
    visit(tree);
    // Test the first crossing on either side. Skipping a front face could
    // incorrectly measure through air and out the back of a neighbouring fold.
    const f=nearest;
    return f&&component[i]===component[f.i]&&!boundary[f.i]&&!boundary[f.j]&&!boundary[f.k]&&
      f.normal.dot(ray.direction)>.2&&f.normal.dot(inward)>.2;
  }
  for(let i=0;i<count;i++){
    inward.set(0,0,0);
    if(normal)inward.fromBufferAttribute(normal,i).normalize().negate();
    const valid=inward.lengthSq()>.5;
    if(!valid)inward.set(0,0,1);
    inward.toArray(result,4*i);
    result[4*i+3]=20;
    if(!valid||boundary[weld[i]])continue;
    ray.origin.copy(points[i]);
    if(!exit(i,inward,0))continue;
    const depth=distance;
    sum.copy(nearest.normal);
    u.set(0,1,0);
    if(Math.abs(inward.y)>.9)u.set(1,0,0);
    u.cross(inward).normalize();
    v.crossVectors(inward,u);
    // Require a majority including the centre. Retain the axial distance
    // (oblique rays overestimate flat slabs), filtering the entry normal.
    let support=1;
    for(let k=0;k<4;k++){
      if(exit(i,k<2?u:v,k%2 ? .22 : -.22)&&Math.abs(distance-depth)<.45*depth){
        sum.add(nearest.normal);support++;
      }
    }
    if(support>=3){
      sum.normalize().toArray(result,4*i);
      result[4*i+3]=1000*depth;
    }
  }
  return result;
}
