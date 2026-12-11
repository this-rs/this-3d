import {checker} from '../textured-rig-lifetime/checker.mjs';

// Original CC0 cloth mesh. Between adjacent horizontal joints each vertex
// blends two transforms, so the triangulated cloth deforms under the clip.
const cols=48,rows=64,joints=8,textureSide=128;
export const rigProfile=Object.freeze({
  id:'wave-cloth',vertices:(cols+1)*(rows+1),triangles:2*cols*rows,joints,textureSide,clip:'wave',
});
export function makeProfileRig(){
  const views=[],accessors=[],parts=[];
  let size=0;
  function view(input){
    const id=views.length,bytes=new Uint8Array((input.length+3)&~3);
    bytes.set(input);
    views.push({buffer:0,byteOffset:size,byteLength:input.length});
    parts.push(bytes);size+=bytes.length;
    return id;
  }
  function attribute(values,componentType,type,count,range={}){
    const stride=componentType===5126?4:componentType===5123?2:1,bytes=new Uint8Array(values.length*stride);
    const dv=new DataView(bytes.buffer);
    for(const [i,n] of values.entries()){
      if(stride===4)dv.setFloat32(i*4,n,true);
      else if(stride===2)dv.setUint16(i*2,n,true);
      else bytes[i]=n;
    }
    accessors.push({bufferView:view(bytes),componentType,type,count,...range});
    return accessors.length-1;
  }
  const pos=[],normal=[],uv=[],skin=[],weights=[],indices=[];
  for(let y=0;y<=rows;y++)for(let x=0;x<=cols;x++){
    pos.push(1.2*x/cols-.6,2*y/rows+.1,0);normal.push(0,0,1);uv.push(x/cols,y/rows);
    const coordinate=y*(joints-1)/rows,a=Math.floor(coordinate),b=Math.min(a+1,joints-1),t=coordinate-a;
    skin.push(a,b,0,0);weights.push(1-t,t,0,0);
    if(y===rows||x===cols)continue;
    const k=y*(cols+1)+x,up=k+cols+1;
    indices.push(k,k+1,up,k+1,up+1,up);
  }
  const count=rigProfile.vertices;
  const attributes={
    POSITION:attribute(pos,5126,'VEC3',count,{min:[-.6,.1,0],max:[.6,2.1,0]}),
    NORMAL:attribute(normal,5126,'VEC3',count),
    TEXCOORD_0:attribute(uv,5126,'VEC2',count),
    JOINTS_0:attribute(skin,5121,'VEC4',count),
    WEIGHTS_0:attribute(weights,5126,'VEC4',count),
  };
  const index=attribute(indices,5123,'SCALAR',indices.length);
  const inverse=attribute(Array.from({length:joints},()=>[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]).flat(),
    5126,'MAT4',joints);
  const clock=attribute([0,.5,1,1.5,2],5126,'SCALAR',5,{min:[0],max:[2]});
  const nodes=[{name:'Cloth',mesh:0,skin:0},{name:'Rig',children:Array.from({length:joints},(_,i)=>i+2)}];
  const channels=[],samplers=[];
  for(let i=0;i<joints;i++){
    nodes.push({name:'Joint'+i});
    // Alternating bands, increasingly flexible toward the top edge.
    const a=(i%2?1:-1)*i/14,z=i/28;
    const output=attribute([0,0,0, a,0,z, 0,0,0, -a,0,-z, 0,0,0],5126,'VEC3',5);
    samplers.push({input:clock,output,interpolation:'LINEAR'});
    channels.push({sampler:i,target:{node:i+2,path:'translation'}});
  }
  const image=view(checker());
  const doc={
    asset:{version:'2.0'},scene:0,scenes:[{nodes:[0,1]}],nodes,
    meshes:[{primitives:[{attributes,indices:index,material:0}]}],
    skins:[{inverseBindMatrices:inverse,skeleton:1,joints:nodes[1].children}],
    materials:[{doubleSided:true,emissiveFactor:[.6,.6,.6],emissiveTexture:{index:0},
      pbrMetallicRoughness:{baseColorTexture:{index:0},metallicFactor:0,roughnessFactor:1}}],
    images:[{bufferView:image,mimeType:'image/png'}],
    textures:[{sampler:0,source:0}],samplers:[{magFilter:9728,minFilter:9728}],
    animations:[{name:rigProfile.clip,channels,samplers}],
    buffers:[{byteLength:size}],bufferViews:views,accessors,
  };
  const json=new TextEncoder().encode(JSON.stringify(doc)),n=(json.length+3)&~3,offset=28+n;
  const bytes=new Uint8Array(offset+size),dv=new DataView(bytes.buffer);
  [0x46546c67,2,bytes.length,n,0x4e4f534a].forEach((value,i)=>dv.setUint32(i*4,value,true));
  bytes.fill(32,20,20+n);bytes.set(json,20);
  dv.setUint32(offset-8,size,true);dv.setUint32(offset-4,0x004e4942,true);
  let pointer=offset;
  for(const part of parts){bytes.set(part,pointer);pointer+=part.length;}
  return bytes;
}
