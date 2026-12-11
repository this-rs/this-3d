// Original synthetic gate markers, with matched origins/extents and no resources.
export function makeMarker(sides,rings,tint){
  // Quantize trig outputs so platform differences in low bits cannot change the approved bytes.
  const quantize=n=>Math.round(n*1e6)/1e6;
  const vertices=[0,1.35,0],indices=[];
  for(let ring=1;ring<=rings;ring++){
    for(let i=0;i<sides;i++){
      const angle=Math.PI*2*i/sides,radius=.68*ring/rings;
      vertices.push(quantize(Math.cos(angle)*radius),quantize(1.35+Math.sin(angle)*radius),0);
    }
  }
  for(let i=0;i<sides;i++)indices.push(0,1+i,1+(i+1)%sides);
  for(let ring=1;ring<rings;ring++){
    for(let i=0;i<sides;i++){
      const a=1+(ring-1)*sides+i,b=1+(ring-1)*sides+(i+1)%sides;
      const c=a+sides,d=b+sides;
      indices.push(a,c,d,a,d,b);
    }
  }
  const posBytes=vertices.length*4,idxBytes=indices.length*2,total=(posBytes+idxBytes+3)&~3;
  const document={
    asset:{version:'2.0'},scene:0,scenes:[{nodes:[0]}],nodes:[{name:'Marker',mesh:0}],
    buffers:[{byteLength:total}],
    bufferViews:[{buffer:0,byteLength:posBytes},{buffer:0,byteOffset:posBytes,byteLength:idxBytes}],
    accessors:[
      {bufferView:0,componentType:5126,count:vertices.length/3,type:'VEC3',min:[-.68,.67,0],max:[.68,2.03,0]},
      {bufferView:1,componentType:5123,count:indices.length,type:'SCALAR'},
    ],
    meshes:[{primitives:[{attributes:{POSITION:0},indices:1,material:0}]}],
    materials:[{pbrMetallicRoughness:{baseColorFactor:[0,0,0,1]},emissiveFactor:tint}],
  };
  const raw=new TextEncoder().encode(JSON.stringify(document));
  const jsonLength=(raw.length+3)&~3,offset=28+jsonLength;
  const result=new Uint8Array(offset+total),dv=new DataView(result.buffer);
  [0x46546c67,2,result.length,jsonLength,0x4e4f534a].forEach((value,i)=>dv.setUint32(i*4,value,true));
  result.fill(32,20,20+jsonLength);
  result.set(raw,20);
  dv.setUint32(offset-8,total,true);dv.setUint32(offset-4,0x004e4942,true);
  vertices.forEach((value,i)=>dv.setFloat32(offset+4*i,value,true));
  indices.forEach((value,i)=>dv.setUint16(offset+posBytes+2*i,value,true));
  return result;
}

export const gateVariants=[
  {id:'gate-detail',sides:48,rings:2,tint:[.8,.025,.5]},
  {id:'gate-simple',sides:8,rings:1,tint:[.025,.65,.75]},
];
