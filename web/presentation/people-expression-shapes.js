import {BufferAttribute,MathUtils,Vector3} from 'three';

const channels=['squint','cheek','wide','press','sneer','inner','outer-left','stretch','lift','smirk'];
const displacement=n=>new BufferAttribute(new Float32Array(3*n),3);

function append(mesh,name,delta,normals){
  const attributes=mesh.geometry.morphAttributes;
  mesh.morphTargetDictionary[name]=attributes.position.length;
  mesh.morphTargetInfluences.push(0);
  delta.name=name;
  attributes.position.push(delta);
  if(attributes.normal)attributes.normal.push(normals??displacement(delta.count));
}

// Raise the outer arch relative to the medial end as the corrugators
// draw together. The original brow-down also lowers the outer tails,
// leaving a high, rounded inner arch even at full contraction.
// The metric field is anchored on the two eye centres, in bind space.
function furrow(face,centre,radius){
  const {position,normal}=face.geometry.attributes;
  const delta=displacement(position.count),normals=displacement(position.count);
  const falloff=(x,w)=>Math.exp(-x*x/(w*w));
  const unit=radius/32;
  function offset(out,x,y,z){
    const u=Math.abs(x);
    const depth=MathUtils.smoothstep(z,-3,10);
    const yWindow=MathUtils.smoothstep(y,4,15)*(1-MathUtils.smoothstep(y,29,53));
    const mask=depth*yWindow*(1-MathUtils.smoothstep(u,48,68));
    const middle=falloff(u-17,15),tail=MathUtils.smoothstep(u,24,46);
    return out.set(-1.6*middle*Math.tanh(x/11),
      -5.3*middle+2.6*tail,.85*middle-.5*tail).multiplyScalar(mask);
  }
  const p=new Vector3(),d=new Vector3(),n=new Vector3(),a=new Vector3(),s=new Vector3();
  for(let i=0;i<position.count;i++){
    const {x,y,z}=p.fromBufferAttribute(position,i).sub(centre).divideScalar(unit);
    if(y<3||y>54||Math.abs(x)>69||z<-4)continue;
    offset(d,x,y,z);
    delta.setXYZ(i,d.x*unit,d.y*unit,d.z*unit);
    if(!normal)continue;
    // Inverse transpose to first order. Differentiate in the same units
    // as the offset, preserving the original seam and eyelid normals.
    n.fromBufferAttribute(normal,i);
    const h=.25;
    a.set(offset(s,x+h,y,z).sub(d).dot(n),offset(s,x,y+h,z).sub(d).dot(n),
      offset(s,x,y,z+h).sub(d).dot(n)).multiplyScalar(-1/h).add(n).normalize().sub(n);
    normals.setXYZ(i,a.x,a.y,a.z);
  }
  return [delta,normals];
}

// Roots have two edges and a shared UV along each shaft. Cache their
// links to the nearest four skin samples once, never per frame. Use a
// spatial grid to avoid a full face search for each individual hair.
function follicles(face,hair){
  const source=face.geometry.attributes.position;
  const {position,uv}=hair.geometry.attributes;
  const cells=new Map(),links=[];
  const point=new Vector3(),p=new Vector3();
  const cell=x=>Math.floor(x/.003);
  const key=(x,y,z)=>(x*2048+y)*2048+z;
  for(let i=0;i<source.count;i++){
    const k=key(cell(source.getX(i)),cell(source.getY(i)),cell(source.getZ(i)));
    if(!cells.has(k))cells.set(k,[]);
    cells.get(k).push(i);
  }
  for(let i=0;i+1<position.count;){
    const first=i;
    point.fromBufferAttribute(position,i).lerp(p.fromBufferAttribute(position,i+1),.5);
    i+=2;
    while(i<position.count&&uv.getY(i)>.051)i+=2;
    const x=cell(point.x),y=cell(point.y),z=cell(point.z);
    const near=[];
    for(let a=x-1;a<=x+1;a++)for(let b=y-1;b<=y+1;b++)for(let c=z-1;c<=z+1;c++){
      const candidates=cells.get(key(a,b,c));
      if(!candidates)continue;
      for(const j of candidates){
        const d=p.fromBufferAttribute(source,j).distanceToSquared(point);
        if(d>16e-6||near.length===4&&d>=near[3].d)continue;
        let k=0;
        while(k<near.length&&near[k].d<=d)k++;
        near.splice(k,0,{j,d,w:1/(d+1e-8)});
        if(near.length>4)near.pop();
      }
    }
    const sum=near.reduce((v,s)=>v+s.w,0);
    for(const n of near)n.w/=sum;
    if(near.length)links.push({first,end:i,near});
  }
  return source=>{
    const delta=displacement(position.count);
    let moved=false;
    for(const {first,end,near} of links){
      point.set(0,0,0);
      for(const {j,w} of near)point.addScaledVector(p.fromBufferAttribute(source,j),w);
      if(point.lengthSq()<1e-10)continue;
      moved=true;
      for(let i=first;i<end;i++)delta.setXYZ(i,point.x,point.y,point.z);
    }
    return moved?delta:undefined;
  };
}

export async function addExpressionShapes({scene,parser}){
  let face,hair;
  scene.traverse(m=>{
    if(m.morphTargetDictionary?.['brow-down']===undefined)return;
    if(m.material?.name==='face')face=m;
    if(m.material?.name==='hair'&&m.geometry.attributes.uv)hair=m;
  });
  const a=scene.getObjectByName('eye_left'),b=scene.getObjectByName('eye_right');
  if(!face||!a||!b||!face.geometry.morphTargetsRelative)return;
  const at=a.getWorldPosition(new Vector3()),other=b.getWorldPosition(new Vector3());
  const radius=at.distanceTo(other)/2;
  if(radius<.01||radius>.06)return;
  const transfer=hair&&follicles(face,hair);
  function install(name,position,normal){
    append(face,name,position,normal);
    const strands=transfer?.(position);
    if(strands)append(hair,name,strands);
  }
  install('knit',...furrow(face,at.lerp(other,.5),radius));
  const {meshes,primitives}=parser.associations.get(face)??{};
  const extra=parser.json.meshes[meshes]?.primitives[primitives]?.extras?.this?.expressions;
  if(!extra)return;
  const count=face.geometry.attributes.position.count;
  const read=id=>{
    const accessor=parser.json.accessors[id];
    if(!Number.isInteger(id)||accessor?.count!==count||accessor.type!=='VEC3')
      throw Error('Invalid People expression accessor');
    return parser.getDependency('accessor',id);
  };
  const sets=await Promise.all(channels.map(name=>{
    const data=extra[name];
    if(data)return Promise.all([read(data.POSITION),read(data.NORMAL)]);
  }));
  sets.forEach((pair,i)=>{if(pair)install(channels[i],...pair);});
}
