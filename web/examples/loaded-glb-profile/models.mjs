// Original CC0 synthetic assets. Quantization makes the manifest digest
// independent of platform differences in the low bits of trig calculations.
const tau=2*Math.PI;
const q=x=>Math.round(x*1e6)/1e6||0;
const clamp=t=>Math.max(0,Math.min(1,t));
export const families=[
  {id:'capsule',detail:[64,30],lite:[12,8],color:[.08,.32,.6],radius:t=>.16+.63*Math.sin(Math.PI*t)**.52},
  {id:'spire',detail:[48,26],lite:[8,7],color:[.56,.25,.07],radius:t=>.16+.64*(1-t)**.7,
    ridge:(t,a)=>1+.12*Math.cos(4*a)},
  {id:'reactor',detail:[72,28],lite:[12,7],color:[.1,.42,.3],radius:t=>.55+.18*Math.cos(4*Math.PI*(t-.5))},
  {id:'stone',detail:[56,22],lite:[10,6],color:[.43,.2,.4],radius:t=>.18+.59*Math.sin(Math.PI*t)**.82,
    ridge:(t,a)=>1+.12*Math.cos(5*a+2*t)+.06*Math.sin(3*a-8*t)},
];
function encodeGlb(json,bytes){
  const raw=new TextEncoder().encode(JSON.stringify(json));
  const jsonSize=(raw.length+3)&~3;
  const buffer=new Uint8Array(28+jsonSize+bytes.length),dv=new DataView(buffer.buffer);
  [0x46546c67,2,buffer.length,jsonSize,0x4e4f534a].forEach((value,i)=>dv.setUint32(i*4,value,true));
  buffer.fill(32,20,20+jsonSize);buffer.set(raw,20);
  dv.setUint32(20+jsonSize,bytes.length,true);dv.setUint32(24+jsonSize,0x004e4942,true);
  buffer.set(bytes,28+jsonSize);
  return buffer;
}

export function marker(family,level){
  const [sides,sections]=family[level],split=level==='detail',height=2.2;
  const positions=[],normals=[],faces=[[],[]],views=[],accessors=[],parts=[];
  const low=[Infinity,Infinity,Infinity],high=[-Infinity,-Infinity,-Infinity];
  const radius=(t,a)=>family.radius(t)*(family.ridge?.(t,a)??1);
  function vertex(x,y,z,nx,ny,nz){
    [x,y,z].map(q).forEach((v,i)=>{positions.push(v);low[i]=Math.min(low[i],v);high[i]=Math.max(high[i],v);});
    normals.push(q(nx),q(ny),q(nz));
  }
  for(let row=0;row<=sections;row++){
    const t=row/sections;
    for(let i=0;i<sides;i++){
      const angle=tau*i/sides,r=radius(t,angle),cos=Math.cos(angle),sin=Math.sin(angle);
      const before=clamp(t-.001),after=clamp(t+.001);
      const ny=-(radius(after,angle)-radius(before,angle))/((after-before)*height),n=Math.hypot(1,ny);
      vertex(r*cos,t*height,r*sin,cos/n,ny/n,sin/n);
    }
  }
  for(let row=0;row<sections;row++){
    const list=faces[Number(split&&row>=sections*.48&&row<sections*.62)];
    for(let i=0;i<sides;i++){
      const a=row*sides+i,b=row*sides+(i+1)%sides,c=a+sides,d=b+sides;
      list.push(a,c,b,b,c,d);
    }
  }
  // Separate seam vertices keep cap normals independent of the side faces.
  for(const end of [0,1]){
    const center=positions.length/3,ny=end?1:-1;
    vertex(0,end*height,0,0,ny,0);
    for(let i=0;i<sides;i++){
      const start=(end*sections*sides+i)*3;
      vertex(positions[start],positions[start+1],positions[start+2],0,ny,0);
      const a=center+1+i,b=center+1+(i+1)%sides;
      faces[0].push(center,...(end?[b,a]:[a,b]));
    }
  }
  let size=0;
  function accessor(values,componentType,type,count,range={}){
    const componentSize=componentType===5126?4:2,byteLength=values.length*componentSize;
    const bytes=new Uint8Array((byteLength+3)&~3),dv=new DataView(bytes.buffer);
    values.forEach((value,i)=>componentType===5126?dv.setFloat32(i*4,value,true):dv.setUint16(i*2,value,true));
    const bufferView=views.length;
    views.push({buffer:0,byteOffset:size,byteLength});parts.push(bytes);size+=bytes.length;
    accessors.push({bufferView,componentType,type,count,...range});
    return accessors.length-1;
  }
  const pos=accessor(positions,5126,'VEC3',positions.length/3,{min:low,max:high});
  const normal=accessor(normals,5126,'VEC3',normals.length/3);
  const drawable=faces.filter(f=>f.length);
  const json={
    asset:{version:'2.0'},scene:0,scenes:[{nodes:[0]}],nodes:[{name:family.id,mesh:0}],
    meshes:[{primitives:drawable.map((face,material)=>({attributes:{POSITION:pos,NORMAL:normal},
      indices:accessor(face,5123,'SCALAR',face.length),material}))}],
    materials:[{pbrMetallicRoughness:{baseColorFactor:[...family.color,1],roughnessFactor:.72}},
      ...(split?[{pbrMetallicRoughness:{baseColorFactor:[.68,.7,.74,1],metallicFactor:.45,roughnessFactor:.4}}]:[])],
    buffers:[{byteLength:size}],bufferViews:views,accessors,
  };
  const bytes=new Uint8Array(size);let offset=0;
  for(const part of parts){bytes.set(part,offset);offset+=part.length;}
  return {bytes:encodeGlb(json,bytes),draws:drawable.length,triangles:drawable.reduce((n,f)=>n+f.length/3,0)};
}
