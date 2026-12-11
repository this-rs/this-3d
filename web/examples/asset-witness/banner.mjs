// Original synthetic two-triangle banner and original 2x2 checker PNG.
// The upper vertices are bound to a moving bone; the lower edge stays hinged.
const png='iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAE0lEQVR4nGP4ryL2/4gkAxADWQAu0gYrZWGgAwAAAABJRU5ErkJggg==';
export function makeBanner({brokenImage=false,imageBytes,multiClip=false}={}){
  const views=[],accessors=[],parts=[];
  let size=0;
  function view(bytes){
    const idx=views.length;
    const padded=new Uint8Array((bytes.length+3)&~3);
    padded.set(bytes);
    views.push({buffer:0,byteOffset:size,byteLength:bytes.length});
    parts.push(padded);
    size+=padded.length;
    return idx;
  }
  function attribute(values,componentType,type,count,range={}){
    const bytes=new Uint8Array(values.length*(componentType===5126?4:componentType===5123?2:1));
    const dv=new DataView(bytes.buffer);
    values.forEach((value,i)=>{
      if(componentType===5126)dv.setFloat32(i*4,value,true);
      else if(componentType===5123)dv.setUint16(i*2,value,true);
      else bytes[i]=value;
    });
    accessors.push({bufferView:view(bytes),componentType,type,count,...range});
    return accessors.length-1;
  }
  const position=attribute([-.45,0,0,.45,0,0,-.45,1.4,0,.45,1.4,0],5126,'VEC3',4,
    {min:[-.45,0,0],max:[.45,1.4,0]});
  const normal=attribute([0,0,1,0,0,1,0,0,1,0,0,1],5126,'VEC3',4);
  const uv=attribute([0,0,1,0,0,1,1,1],5126,'VEC2',4);
  const joints=attribute([0,0,0,0,0,0,0,0,1,0,0,0,1,0,0,0],5121,'VEC4',4);
  const weights=attribute([1,0,0,0,1,0,0,0,1,0,0,0,1,0,0,0],5126,'VEC4',4);
  const indices=attribute([0,1,2,1,3,2],5123,'SCALAR',6);
  const bounds=attribute([0,1,2],5126,'SCALAR',3,{min:[0],max:[2]});
  const move=attribute([0,0,0,1.1,0,0,0,0,0],5126,'VEC3',3);
  const settle=multiClip?attribute([-.7,0,0,-.2,0,0,0,0,0],5126,'VEC3',3):undefined;
  const pixels=imageBytes?new Uint8Array(imageBytes):Uint8Array.from(atob(png),c=>c.charCodeAt(0));
  if(brokenImage)pixels.fill(0,41,60); // Damage only the synthetic image data.
  const bitmap=view(pixels);
  const doc={
    asset:{version:'2.0'},scene:0,scenes:[{nodes:[0,1]}],
    nodes:[{name:'Cloth',mesh:0,skin:0},{name:'Hinge',children:[2]},{name:'Tip'}],
    meshes:[{primitives:[{attributes:{POSITION:position,NORMAL:normal,TEXCOORD_0:uv,JOINTS_0:joints,WEIGHTS_0:weights},indices,material:0}]}],
    skins:[{skeleton:1,joints:[1,2]}],
    images:[{bufferView:bitmap,mimeType:'image/png'}],
    samplers:[{magFilter:9728,minFilter:9728}],
    textures:[{sampler:0,source:0}],
    materials:[{doubleSided:true,pbrMetallicRoughness:{baseColorTexture:{index:0},metallicFactor:0,roughnessFactor:1}}],
    animations:[{name:'wave',channels:[{sampler:0,target:{node:2,path:'translation'}}],
      samplers:[{input:bounds,output:move,interpolation:'LINEAR'}]}],
    buffers:[{byteLength:size}],bufferViews:views,accessors,
  };
  if(multiClip)doc.animations.push({name:'settle',channels:[{sampler:0,target:{node:2,path:'translation'}}],
    samplers:[{input:bounds,output:settle,interpolation:'LINEAR'}]});
  const json=new TextEncoder().encode(JSON.stringify(doc));
  const jsonSize=(json.length+3)&~3;
  const bytes=new Uint8Array(28+jsonSize+size);
  const header=new DataView(bytes.buffer);
  [0x46546c67,2,bytes.length,jsonSize,0x4e4f534a].forEach((value,i)=>header.setUint32(i*4,value,true));
  bytes.fill(32,20,20+jsonSize);
  bytes.set(json,20);
  header.setUint32(20+jsonSize,size,true);
  header.setUint32(24+jsonSize,0x004e4942,true);
  let offset=28+jsonSize;
  for(const part of parts){bytes.set(part,offset);offset+=part.length;}
  return bytes;
}
