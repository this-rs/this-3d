import {Box3,DynamicDrawUsage,MathUtils,Triangle,Vector3} from 'three';

const {clamp,smoothstep}=MathUtils;
const v=()=>new Vector3();

// The palm and adjacent digits can press on the pad between two of
// their vertices. Keep the actual triangles, excluding the moving
// finger itself. The index is captured before swapping the render LOD.
// All points are in mesh space, including the live soft-tissue offsets.
function opposingSurface(mesh,id){
  const bone=mesh.skeleton.bones[id];
  const digit=bone.name.match(/^((Left|Right)Hand)(Thumb|Index|Middle|Ring|Pinky)3$/);
  if(!digit)return;
  const {index,attributes:{skinIndex}}=mesh.geometry;
  const own=digit[1]+digit[3];
  const other=mesh.skeleton.bones.map(b=>b.name.startsWith(digit[1])&&!b.name.startsWith(own));
  const points=new Map(),faces=[];
  function take(i){
    if(!points.has(i))points.set(i,v());
    return points.get(i);
  }
  for(let f=0;f<index.count;f+=3){
    const i=index.getX(f),j=index.getX(f+1),k=index.getX(f+2);
    if(!other[skinIndex.getX(i)]||!other[skinIndex.getX(j)]||!other[skinIndex.getX(k)])continue;
    faces.push(new Triangle(take(i),take(j),take(k)));
  }
  if(!faces.length)return;
  const box=new Box3(),bounds=new Box3(),near=v(),margin=.0024;
  return patch=>{
    bounds.makeEmpty();
    for(const node of patch)if(node.volar)bounds.expandByPoint(node.p);
    if(bounds.isEmpty())return;
    bounds.expandByScalar(margin);
    for(const [index,p] of points)mesh.getVertexPosition(index,p);
    for(const face of faces){
      box.makeEmpty().expandByPoint(face.a).expandByPoint(face.b).expandByPoint(face.c);
      if(!box.intersectsBox(bounds))continue;
      box.expandByScalar(margin);
      for(const node of patch){
        if(!node.volar||!box.containsPoint(node.p))continue;
        face.closestPointToPoint(node.p,near);
        const d2=near.distanceToSquared(node.p);
        if(d2<node.distance2)node.distance2=d2;
      }
    }
  };
}

// A dimensionless local closure, not a pressure in pascals. Measured
// on the source cage, then prolonged along the same edges as the living
// skin. A rigid rotation or translation must not flatten a print.
export function bindPadLoad(mesh,id,{geometry,source,skip,a,b}){
  if(typeof id!=='number')return;
  const {digitPad:pad,position,fingerOffset}=geometry.attributes;
  if(!pad||pad.itemSize<4||!fingerOffset)return;
  const {index}=mesh.geometry;
  const opposite=opposingSurface(mesh,id);
  const links=new Map(),weld=new Map();
  const vertices=source.map((i,k)=>{
    const rest=v().fromBufferAttribute(position,k);
    const key=rest.x+','+rest.y+','+rest.z;
    if(!weld.has(key))weld.set(key,{rest,k,p:v(),volar:pad.getZ(k)>.34,
      area:0,loss:0,distance2:Infinity,value:0});
    const node=weld.get(key);
    links.set(i,node);
    return node;
  });
  const patch=[...weld.values()],faces=[];
  const edges=v(),across=v();
  function area(a,b,c){return edges.subVectors(b,a).cross(across.subVectors(c,a)).length();}
  for(const f of skip){
    const i=links.get(index.getX(f)),j=links.get(index.getX(f+1)),k=links.get(index.getX(f+2));
    const ref=area(i.rest,j.rest,k.rest);
    if(ref<1e-11)continue;
    i.area+=ref;j.area+=ref;k.area+=ref;
    faces.push({i,j,k,ref});
  }
  // With the full digit frame enabled, x is the displacement mask
  // and y can carry closure. z and w remain in material coordinates.
  pad.setUsage(DynamicDrawUsage);
  const delta=v(),d=pad.array;
  return frame=>{
    for(const n of patch){
      n.loss=0;n.distance2=Infinity;
      n.p.copy(n.rest).applyMatrix4(frame).add(delta.fromBufferAttribute(fingerOffset,n.k));
    }
    for(const {i,j,k,ref} of faces){
      const diff=ref-area(i.p,j.p,k.p);
      i.loss+=diff;j.loss+=diff;k.loss+=diff;
    }
    opposite?.(patch);
    let dirty=false;
    for(const n of patch){
      const strain=smoothstep(n.loss/Math.max(1e-11,n.area),.016,.26);
      const touch=1-smoothstep(Math.sqrt(n.distance2),.00019,.0024);
      const value=clamp(1-(1-.74*strain)*(1-touch),0,1);
      if(Math.abs(n.value-value)>.0005||(!value&&n.value)){
        n.value=value;dirty=true;
      }
    }
    if(!dirty)return;
    for(let i=0;i<vertices.length;i++)d[4*i+1]=vertices[i].value;
    for(let i=vertices.length;i<pad.count;i++)d[4*i+1]=.5*(d[4*a[i]+1]+d[4*b[i]+1]);
    pad.needsUpdate=true;
  };
}
