import {createHash} from 'node:crypto';

// A purpose-built asymmetric triangle: one root, one tip with bind-pose
// translation, and an optional relative morph to exercise admission.
export function leafAsset(tipTravel,withMorph=false,withRotation=false,{animatedMorph=withMorph, edit=()=>{}}={}){
  const accessors=[], bufferViews=[], parts=[];
  let offset=0;
  function add(data,componentType,type,count,limits={}){
    const bytes=Buffer.from(data.buffer,data.byteOffset,data.byteLength);
    const pad=Buffer.alloc((4-bytes.length%4)%4);
    bufferViews.push({buffer:0,byteOffset:offset,byteLength:bytes.length});
    accessors.push({bufferView:bufferViews.length-1,componentType,type,count,...limits});
    parts.push(bytes,pad);offset+=bytes.length+pad.length;
    return accessors.length-1;
  }
  const f=(values,type,count,limits)=>add(Float32Array.from(values),5126,type,count,limits);
  const position=f([0,0,0, 1,0,0, 0,1,0],'VEC3',3,{min:[0,0,0],max:[1,1,0]});
  const joints=add(Uint8Array.from([0,0,0,0, 1,0,0,0, 0,1,0,0]),5121,'VEC4',3);
  const weights=f([1,0,0,0, 1,0,0,0, ...(withRotation?[.25,.75,0,0]:[1,0,0,0])],'VEC4',3);
  const deformation=withMorph?f([0,0,0, 0,0,2, 0,0,0],'VEC3',3,{min:[0,0,0],max:[0,0,2]}):null;
  const inv=x=>[1,0,0,0, 0,1,0,0, 0,0,1,0, x,0,0,1];
  const bind=f([...inv(0),...inv(-1)],'MAT4',2);
  const time=f([0,1],'SCALAR',2,{min:[0],max:[1]});
  const move=withRotation?f([0,0,0,1, 0,0,1,0],'VEC4',2):f([1,0,0, 1+tipTravel,0,0],'VEC3',2);
  const inflate=withMorph&&animatedMorph?f([0,1],'SCALAR',2):null;
  const bin=Buffer.concat(parts),doc={
    asset:{version:'2.0'},scene:0,scenes:[{nodes:[0,1]}],
    nodes:[{name:'Sheet',mesh:0,skin:0},{name:'Base',children:[2]},{name:'Tip',translation:[1,0,0]}],
    buffers:[{byteLength:bin.length}],bufferViews,accessors,
    meshes:[{...(withMorph?{weights:[0],extras:{targetNames:['bow']}}:{}),primitives:[
      {attributes:{POSITION:position,JOINTS_0:joints,WEIGHTS_0:weights},...(withMorph?{targets:[{POSITION:deformation}]}:{})}
    ]}],
    skins:[{joints:[1,2],skeleton:1,inverseBindMatrices:bind}],
    animations:[{name:'flex',samplers:[{input:time,output:move},...(inflate!==null?[{input:time,output:inflate}]:[])],channels:[
      {sampler:0,target:{node:2,path:withRotation?'rotation':'translation'}},...(inflate!==null?[{sampler:1,target:{node:0,path:'weights'}}]:[])
    ]}],
  };
  edit(doc,bin);
  const raw=Buffer.from(JSON.stringify(doc));
  const json=Buffer.concat([raw,Buffer.alloc((4-raw.length%4)%4,0x20)]);
  const header=Buffer.alloc(20), chunk=Buffer.alloc(8);
  [0x46546c67,2,28+json.length+bin.length,json.length,0x4e4f534a].forEach((x,i)=>header.writeUInt32LE(x,4*i));
  chunk.writeUInt32LE(bin.length);chunk.writeUInt32LE(0x004e4942,4);
  const bytes=Buffer.concat([header,json,chunk,bin]);
  return {id:'leaf',bytes,sha256:createHash('sha256').update(bytes).digest('hex'),
    license:'CC0-1.0',provenance:'Original synthetic triangle with a skin and one morph'};
}
