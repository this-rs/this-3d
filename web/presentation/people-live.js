import {BufferAttribute,DataTexture,FloatType,Mesh,MeshDepthMaterial,MeshDistanceMaterial,RGBAFormat,RGBADepthPacking} from 'three';

// The GLB stays inside its catalogue budget. A separate local file holds
// the native People Live cage and the links of the *exported* vertices.
export function readAnatomy(bytes){
  if(!(bytes instanceof Uint8Array)||bytes.length<32||bytes.length>16*1024*1024)
    throw Error('Invalid People anatomy size');
  if(bytes.byteOffset%4)bytes=Uint8Array.from(bytes);
  const header=new DataView(bytes.buffer,bytes.byteOffset,8),n=header.getUint32(4,true);
  if(header.getUint32(0,true)!==0x3144414e||n%4||n>bytes.length-8||n>65536)
    throw Error('Invalid People anatomy header');
  const {liveBytes,vertices,positionHash}=JSON.parse(new TextDecoder().decode(bytes.subarray(8,8+n)));
  if(!Number.isSafeInteger(liveBytes)||liveBytes<24||!Number.isInteger(positionHash)||
     !Array.isArray(vertices)||!vertices.length||vertices.length>32||
     !vertices.every(v=>Number.isSafeInteger(v)&&v>0&&v<500000))throw Error('Invalid People anatomy metadata');
  const begin=8+n,end=begin+Math.ceil(liveBytes/4)*4;
  if(end+8*vertices.reduce((a,b)=>a+b)!==bytes.length)throw Error('Incomplete People anatomy');
  let cursor=bytes.byteOffset+end;
  const links=vertices.map(count=>{
    const view=new Uint16Array(bytes.buffer,cursor,count*4);
    cursor+=count*8;
    return view;
  });
  return {live:bytes.subarray(begin,begin+liveBytes),links,positionHash};
}

// Two adjacent RGBA texels per point. Three barycentric samples reproduce
// live::linked, before linear blend skinning, on cloth as well as skin.
const code=/* glsl */`
attribute vec4 liveLink;
uniform highp sampler2D livingCage;
vec3 peoplePoint(int i,int offset){
  return texelFetch(livingCage,ivec2((i&127)*2+offset,i>>7),0).xyz;
}
vec3 peopleDelta(int offset){
  ivec4 link=ivec4(liveLink);
  if(link.x==65535)return vec3(0.);
  float a=float(link.w&255)/255.,b=float(link.w>>8)/255.;
  return a*peoplePoint(link.x,offset)+b*peoplePoint(link.y,offset)+(1.-a-b)*peoplePoint(link.z,offset);
}
`;
function dress(material,texture,normal){
  const before=material.onBeforeCompile,key=material.customProgramCacheKey();
  material.customProgramCacheKey=()=>key+'-live-'+Number(normal);
  material.onBeforeCompile=function(shader,renderer){
    before.call(this,shader,renderer);
    shader.uniforms.livingCage={value:texture};
    shader.vertexShader=code+shader.vertexShader.replace('#include <skinning_vertex>',
      'transformed+=peopleDelta(0);\n$&');
    if(normal)shader.vertexShader=shader.vertexShader.replace('#include <skinnormal_vertex>',
      'objectNormal+=peopleDelta(1);\n$&');
  };
}

export function linkDelta(link,index,values,offset,out){
  const j=index*4;
  if(link[j]===65535)return out.set(0,0,0);
  const a=(link[j+3]&255)/255,b=(link[j+3]>>8)/255,c=1-a-b;
  const u=link[j]*8+offset,v=link[j+1]*8+offset,w=link[j+2]*8+offset;
  return out.set(a*values[u]+b*values[v]+c*values[w],
    a*values[u+1]+b*values[v+1]+c*values[w+1],a*values[u+2]+b*values[v+2]+c*values[w+2]);
}

export function liveSolver(wasm,data){
  const {live,links,positionHash}=readAnatomy(data);
  const {memory,reserve,bind,turns,solve,metrics}=new WebAssembly.Instance(wasm).exports;
  const ptr=reserve(live.length);
  if(!ptr)throw Error('People anatomy memory');
  new Uint8Array(memory.buffer,ptr,live.length).set(live);
  const count=bind();
  if(!count||count>=65535)throw Error('Invalid People Live cage');
  for(const l of links)for(let i=0;i<l.length;i+=4){
    if(l[i]===65535)continue;
    if(Math.max(l[i],l[i+1],l[i+2])>=count||(l[i+3]&255)+(l[i+3]>>8)>255)
      throw Error('Invalid People Live binding');
  }
  const height=Math.ceil(count/128),local=turns();
  // Rust may grow its heap during the first evaluation. Never retain a
  // typed array referencing the old, detached WebAssembly memory.
  const input=new Float32Array(53*4);
  for(let i=3;i<input.length;i+=4)input[i]=1;
  let values;
  function sample(){
    new Float32Array(memory.buffer,local,input.length).set(input);
    const output=solve();
    if(!output)throw Error('People Live solve failed');
    if(values?.buffer!==memory.buffer||values.byteOffset!==output)
      values=new Float32Array(memory.buffer,output,height*256*4);
    return values;
  }
  function volume(){
    const ptr=metrics?.();
    if(!ptr)return;
    const [columns,m,f,a,em,ef,ea,minSignedRatio,maxOffsetM,active]=new Float32Array(memory.buffer,ptr,10);
    return {columns,tetrahedra:[m,f,a],meanRelativeError:[em,ef,ea],minSignedRatio,maxOffsetM,active};
  }
  return {input,sample,links,count,height,positionHash,volume};
}

export function bindAnatomy(gltf,{wasm,data}){
  const solver=liveSolver(wasm,data);
  const {parser,scene}=gltf,body=parser.json.nodes.find(n=>n.name==='body')?.mesh;
  const meshes=[];
  scene.traverse(m=>{
    if(!m.isSkinnedMesh)return;
    const id=parser.associations.get(m);
    if(id?.meshes===body&&Number.isInteger(id.primitives))meshes[id.primitives]=m;
  });
  if(meshes.length!==solver.links.length)throw Error('Wrong People Live body');
  // FNV-1a on the ordered position bytes detects stale or swapped sidecars
  // even when different designs happen to have identical vertex counts.
  let hash=2166136261;
  for(const [i,m] of meshes.entries()){
    const position=m?.geometry.attributes.position;
    if(!position||position.count*4!==solver.links[i].length)throw Error('Wrong People Live surface');
    const p=position.array;
    for(const byte of new Uint8Array(p.buffer,p.byteOffset,p.byteLength))hash=Math.imul(hash^byte,16777619);
  }
  if((hash>>>0)!==solver.positionHash)throw Error('People anatomy belongs to a different body');
  const bones=meshes[0].skeleton.bones.slice(0,53);
  if(bones.length!==53||bones[0].name!=='Hips')throw Error('Wrong People skeleton');
  const texture=new DataTexture(solver.sample(),256,solver.height,RGBAFormat,FloatType);
  texture.needsUpdate=true;
  const decorated=new Set(),added=[];
  for(const [i,mesh] of meshes.entries()){
    const link=solver.links[i];
    mesh.geometry.setAttribute('liveLink',new BufferAttribute(link,4));
    for(const key of ['customDepthMaterial','customDistanceMaterial']){
      if(mesh[key])continue;
      mesh[key]=key==='customDepthMaterial'?new MeshDepthMaterial({depthPacking:RGBADepthPacking}):new MeshDistanceMaterial();
      added.push(mesh[key]);
    }
    for(const material of [mesh.material,mesh.customDepthMaterial,mesh.customDistanceMaterial]){
      if(decorated.has(material))continue;
      dress(material,texture,material===mesh.material);
      decorated.add(material);
    }
    // CPU probes and raycasts use precisely the same interpolated offsets.
    const delta=mesh.position.clone();
    mesh.getVertexPosition=function(index,out){
      Mesh.prototype.getVertexPosition.call(this,index,out);
      out.add(linkDelta(link,index,texture.image.data,0,delta));
      return this.applyBoneTransform(index,out);
    };
  }
  let last=-Infinity;
  function update(seconds,interval=0){
    // Distant pedestrians can hold the pre-skinning correction between
    // samples. The walk, articulated bones and contacts still run every frame.
    if(seconds>last&&seconds-last<interval-1e-6)return;
    let changed=false;
    for(let i=0;i<bones.length;i++){
      const q=bones[i].quaternion,k=i*4,t=solver.input;
      if(Math.abs(q.x-t[k])+Math.abs(q.y-t[k+1])+Math.abs(q.z-t[k+2])+Math.abs(q.w-t[k+3])<1e-7)continue;
      q.toArray(t,k);
      changed=true;
    }
    if(!changed)return;
    texture.image.data=solver.sample();
    last=seconds;
    texture.needsUpdate=true;
  }
  return {count:solver.count,volume:solver.volume,update,dispose(){
    for(const mesh of meshes){delete mesh.getVertexPosition;mesh.geometry.deleteAttribute('liveLink');}
    for(const material of added)material.dispose();
    texture.dispose();
  }};
}
