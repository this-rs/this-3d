import {BufferAttribute,DynamicDrawUsage,Matrix4,Vector3} from 'three';

const v=()=>new Vector3();
const ab=v(),ac=v(),axis=v(),ga=v(),gb=v(),gc=v(),temp=v();
function area(a,b,c,out){
  return out.crossVectors(ab.subVectors(b,a),ac.subVectors(c,a));
}

// The hand stays in mesh space even for a pedestrian far from the origin.
// Weld the UV seams and retain the palm as the fixed boundary. Include the
// webs between digits and the triangles spanning the palm boundary.
function bind(mesh){
  const {skeleton:{bones,boneInverses},geometry:{index,attributes:{position,skinWeight,skinIndex}}}=mesh;
  const palette=bones.map((b,i)=>({b,inverse:boneInverses[i],matrix:new Matrix4(),
    hand:b.name.includes('Hand'),side:b.name.startsWith('Left')?1:2,digit:/Hand\w+[123]$/.test(b.name)}));
  const weld=new Map(),vertices=[],points=[],faces=[];
  let first=Infinity,last=-Infinity;
  for(let i=0;i<position.count;i++){
    let max=0,primary;
    for(let k=0;k<4;k++){
      const weight=skinWeight.getComponent(i,k);
      if(weight>max){max=weight;primary=palette[skinIndex.getComponent(i,k)];}
    }
    if(!primary?.hand)continue;
    const base=temp.fromBufferAttribute(position,i);
    let point=weld.get(base.x);
    while(point&&!point.base.equals(base))point=point.next;
    if(!point){
      const blend=[];
      for(let k=0;k<4;k++){
        const w=skinWeight.getComponent(i,k);
        if(w)blend.push({m:palette[skinIndex.getComponent(i,k)].matrix.elements,w});
      }
      point={base:base.clone(),i,ids:[],blend,free:primary.digit?1:0,side:primary.side,
        faces:[],source:v(),p:v(),r:new Float64Array(9),next:weld.get(base.x)};
      weld.set(base.x,point);
      points.push(point);
    }
    first=Math.min(i,first);last=Math.max(i,last);
    vertices[i]=point;
    point.ids.push(i);
  }
  for(let i=0;i<index.count;i+=3){
    const a=vertices[index.getX(i)],b=vertices[index.getX(i+1)],c=vertices[index.getX(i+2)];
    if(!a||!b||!c||!(a.free||b.free||c.free))continue;
    const n=area(a.base,b.base,c.base,v()),rest=n.length();
    if(rest<2e-11)continue;
    n.divideScalar(rest);
    // Mean-ratio quality is one for an equilateral triangle. A thin UV
    // sliver amplifies even a tiny change of its short altitude. Hold
    // those faces closer to rest than the well-conditioned patches.
    const scale=ab.lengthSq()+ac.lengthSq()+b.base.distanceToSquared(c.base);
    const quality=2*Math.sqrt(3)*rest/scale,thin=Math.max(0,1-2*quality);
    const min=rest*(.46+.16*thin),max=rest*(2.12-.60*thin);
    const face={a,b,c,n,rest,min,max,normal:v(),scheduled:0};
    faces.push(face);
    for(const u of [a,b,c])u.faces.push(face);
  }
  return {palette,points:points.filter(p=>p.faces.length),faces,first,last};
}

// Position and linear part of the same blended transform. Hand vertices
// have no expression or shoulder morph targets in the native rig.
function skin(u,p){
  const r=u.r;
  r.fill(0);
  let x=0,y=0,z=0;
  for(const {m,w} of u.blend){
    r[0]+=w*m[0];r[1]+=w*m[1];r[2]+=w*m[2];
    r[3]+=w*m[4];r[4]+=w*m[5];r[5]+=w*m[6];
    r[6]+=w*m[8];r[7]+=w*m[9];r[8]+=w*m[10];
    x+=w*m[12];y+=w*m[13];z+=w*m[14];
  }
  u.source.set(r[0]*p.x+r[3]*p.y+r[6]*p.z+x,
    r[1]*p.x+r[4]*p.y+r[7]*p.z+y,r[2]*p.x+r[5]*p.y+r[8]*p.z+z);
  u.p.copy(u.source);
}

function transport({a:{r:a},b:{r:b},c:{r:c},n:{x,y,z},normal}){
  normal.set((a[0]+b[0]+c[0])*x+(a[3]+b[3]+c[3])*y+(a[6]+b[6]+c[6])*z,
    (a[1]+b[1]+c[1])*x+(a[4]+b[4]+c[4])*y+(a[7]+b[7]+c[7])*z,
    (a[2]+b[2]+c[2])*x+(a[5]+b[5]+c[5])*y+(a[8]+b[8]+c[8])*z).normalize();
}

// Project the double-area vector onto a spherical shell cut by the
// transported normal's half-space. Aim inside the acceptance limits to
// allow for neighbouring constraints and the soft tissue in the rest pose.
// The three gradients sum to zero. The palm is a fixed boundary.
const radius=.002;
function move(u,g,s){
  if(!u.free)return;
  u.p.addScaledVector(g,s);
  const d=u.p.distanceToSquared(u.source);
  if(d>radius*radius)u.p.lerp(u.source,1-radius/Math.sqrt(d));
}
function project({a,b,c,rest,min,max,normal}){
  const n=area(a.p,b.p,c.p,axis),size=n.length(),signed=n.dot(normal);
  const desired=Math.max(min,Math.min(max,size));
  if(Math.abs(desired-size)<.0002*rest&&signed>=.20*rest)return false;
  if(signed*desired>=.2*rest*size&&size>1e-18)temp.copy(n).multiplyScalar(desired/size);
  else{
    temp.copy(n).addScaledVector(normal,-signed);
    const tangent=Math.sqrt(Math.max(0,desired**2-(.2*rest)**2));
    if(temp.lengthSq()>1e-22)temp.setLength(tangent).addScaledVector(normal,.2*rest);
    else temp.copy(normal).multiplyScalar(desired);
  }
  n.subVectors(temp,n);
  const error=n.length();
  if(error<.0002*rest)return false;
  n.divideScalar(error);
  ga.subVectors(b.p,c.p).cross(n);
  gb.copy(ac).cross(n);
  gc.crossVectors(n,ab);
  const norm=a.free*ga.lengthSq()+b.free*gb.lengthSq()+c.free*gc.lengthSq();
  if(norm<1e-18)return false;
  const step=.9*error/norm;
  move(a,ga,step);move(b,gb,step);move(c,gc,step);
  return true;
}

export function bindFingerProjection(mesh,linkDelta){
  if(!mesh?.geometry.index)return;
  const g=mesh.geometry,links=g.attributes.liveLink.array;
  const dynamic=name=>{
    const a=new BufferAttribute(new Float32Array(3*g.attributes.position.count),3).setUsage(DynamicDrawUsage);
    g.setAttribute(name,a);
    return a;
  };
  const offset=dynamic('fingerOffset'),turn=dynamic('fingerTurn');
  const bones=mesh.skeleton.bones.filter(b=>/Hand\w+[123]$/.test(b.name));
  const pending=[[],[]],before=v(),after=v(),p=v();
  let generation=0;
  function revisit(u,next){
    for(const f of u.faces){
      if(f.scheduled===generation)continue;
      f.scheduled=generation;
      next.push(f);
    }
  }
  let model,dirty=false;
  function solve(values,sides){
    const {palette,points,faces}=model??=bind(mesh);
    for(const {b,inverse,matrix} of palette)
      matrix.multiplyMatrices(mesh.bindMatrixInverse,b.matrixWorld).multiply(inverse).multiply(mesh.bindMatrix);
    for(const u of points)if(u.side&sides)skin(u,linkDelta(links,u.i,values,0,p).add(u.base));
    // Sweep once, then revisit only the one-ring of changed triangles.
    let sweep=faces;
    for(let i=0;i<64&&sweep.length;i++){
      const next=pending[i%2];
      next.length=0;
      generation++;
      for(const f of sweep){
        if(!i){
          if(!(f.a.side&sides))continue;
          transport(f);
        }
        if(project(f)){
          dirty=true;
          revisit(f.a,next);revisit(f.b,next);revisit(f.c,next);
        }
      }
      sweep=next;
    }
    if(!dirty)return;
    for(const u of points){
      if(!(u.side&sides)||u.p.equals(u.source))continue;
      before.set(0,0,0);after.set(0,0,0);
      for(const {a,b,c} of u.faces){
        before.add(area(a.source,b.source,c.source,temp));
        after.add(area(a.p,b.p,c.p,temp));
      }
      // Apply the one-ring's rotation to the authored shading normal.
      // Cayley coordinates keep a zero correction strictly neutral.
      before.normalize();after.normalize();
      axis.crossVectors(before,after).divideScalar(Math.max(1,1+before.dot(after)));
      temp.subVectors(u.p,u.source);
      for(const i of u.ids){
        temp.toArray(offset.array,3*i);
        axis.toArray(turn.array,3*i);
      }
    }
  }
  return {update(values){
    const reset=dirty;
    if(reset){
      offset.array.fill(0,3*model.first,3*model.last+3);
      turn.array.fill(0,3*model.first,3*model.last+3);
      dirty=false;
    }
    // A resting pedestrian has no hand buffers to fit. Build the patch
    // lazily and restrict one-handed gestures to the active side.
    let sides=0;
    for(const b of bones)if(Math.abs(b.quaternion.w)<.999)sides|=b.name.startsWith('Left')?1:2;
    if(sides)solve(values,sides);
    if(reset||dirty)for(const attr of [offset,turn]){
      if(!attr.updateRanges.length)attr.addUpdateRange(3*model.first,3*(1+model.last-model.first));
      attr.needsUpdate=true;
    }
  },dispose(){g.deleteAttribute('fingerOffset');g.deleteAttribute('fingerTurn');}};
}
