import {bindJointPatch} from './people-joint-project.js';
import {refinePads} from './people-pads.js';
import {toolMass} from './people-grasp.js';
import {bindArmSections} from './people-arm-sections.js';
import {bindContacts,referenceSurface} from './people-contact.js';
import {bindFingerProjection} from './people-finger-project.js';
import {fitFolds} from './people-crease-fit.js';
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
  const {liveBytes,vertices,positionHash,contactPoints=0}=JSON.parse(new TextDecoder().decode(bytes.subarray(8,8+n)));
  if(!Number.isSafeInteger(liveBytes)||liveBytes<24||!Number.isInteger(positionHash)||
     !Array.isArray(vertices)||!vertices.length||vertices.length>32||
     !vertices.every(v=>Number.isSafeInteger(v)&&v>0&&v<500000))throw Error('Invalid People anatomy metadata');
  const begin=8+n,end=begin+Math.ceil(liveBytes/4)*4;
  if(!Number.isInteger(contactPoints)||contactPoints<0||contactPoints>=65535||
     end+8*(vertices.reduce((a,b)=>a+b)+contactPoints)!==bytes.length)throw Error('Incomplete People anatomy');
  let cursor=bytes.byteOffset+end;
  const links=vertices.map(count=>{
    const view=new Uint16Array(bytes.buffer,cursor,count*4);
    cursor+=count*8;
    return view;
  });
  const contacts=bytes.subarray(cursor-bytes.byteOffset);
  for(let i=0;i<contacts.length;i+=8){
    if(Math.max(contacts[i],contacts[i+1],contacts[i+2],contacts[i+3])>=53||
       contacts[i+4]+contacts[i+5]+contacts[i+6]+contacts[i+7]!==255)
      throw Error('Invalid People contact weights');
  }
  return {live:bytes.subarray(begin,begin+liveBytes),links,positionHash,contacts};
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
function dress(material,texture,normal,contact,fingers,joints,turn,knit){
  const before=material.onBeforeCompile,key=material.customProgramCacheKey();
  material.customProgramCacheKey=()=>key+'-live-'+Number(normal)+'-'+Number(contact)+'-'+Number(fingers)+'-'+Number(joints)+'-'+Number(turn)+'-'+Number(knit);
  material.onBeforeCompile=function(shader,renderer){
    before.call(this,shader,renderer);
    shader.uniforms.livingCage={value:texture};
    shader.vertexShader=code+shader.vertexShader.replace('#include <skinning_vertex>',
      'transformed+=peopleDelta(0);\n$&');
    if(contact)shader.vertexShader='attribute vec3 clothContact;\n'+shader.vertexShader.replace(
      '#include <skinning_vertex>','$&\ntransformed+=clothContact;');
    if(normal)shader.vertexShader=shader.vertexShader.replace('#include <skinnormal_vertex>',
      'objectNormal+=peopleDelta(1);\n$&');
    if(joints)shader.vertexShader='attribute vec3 jointOffset;\n'+shader.vertexShader.replace(
      '#include <skinning_vertex>','$&\ntransformed+=jointOffset;');
    if(normal&&knit){
      if(material.defines?.PEOPLE_ARM_AO)
        shader.vertexShader='attribute float knitOpen;\n'+shader.vertexShader.replace(
          '#include <project_vertex>', 'armFree=max(armFree,knitOpen);\n$&');
      shader.vertexShader='attribute vec3 knitNormal;\n'+shader.vertexShader.replace(
        '#include <skinnormal_vertex>',`$&
        if(dot(knitNormal,knitNormal)>.5){
          float bend=dot(knitNormal,normalize(objectNormal));
          objectNormal=normalize(mix(knitNormal,objectNormal,.22*smoothstep(.85,.99,bend)));
        }`);
      // The unperturbed normal can be grazing at an armhole. Do not
      // reflect an entire bright sky from an inward-facing fibre.
      shader.fragmentShader=shader.fragmentShader.replace('#include <normal_fragment_maps>',`$&
        vec3 knitView=normalize(vViewPosition);
        float fibreView=dot(normal,knitView);
        normal=normalize(normal+knitView*max(0.,.20-fibreView));
        roughnessFactor=max(roughnessFactor,.58);`);
    }else if(normal&&turn)shader.vertexShader='attribute vec3 jointTurn;\n'+shader.vertexShader.replace(
      '#include <skinnormal_vertex>',`$&
      vec3 jointSwing=cross(jointTurn,objectNormal);
      objectNormal+=2.*(jointSwing+cross(jointTurn,jointSwing))/(1.+dot(jointTurn,jointTurn));`);
    if(fingers){
      shader.vertexShader='attribute vec3 fingerOffset;\n'+shader.vertexShader.replace(
        '#include <skinning_vertex>','$&\ntransformed+=fingerOffset;');
      if(normal||shader.defines?.PEOPLE_RAISED)shader.vertexShader=
        '#define PEOPLE_DIGIT_TURN\nattribute vec3 fingerTurn;\n'+shader.vertexShader;
      if(normal)shader.vertexShader=shader.vertexShader.replace(
        '#include <skinnormal_vertex>',`$&
        vec3 fingerSwing=cross(fingerTurn,objectNormal);
        objectNormal+=2.*(fingerSwing+cross(fingerTurn,fingerSwing))/(1.+dot(fingerTurn,fingerTurn));`);
    }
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
  const {live,links,positionHash,contacts}=readAnatomy(data);
  const {memory,reserve,bind,turns,solve,metrics,step,motion,effort,load_metrics}=new WebAssembly.Instance(wasm).exports;
  const ptr=reserve(live.length);
  if(!ptr)throw Error('People anatomy memory');
  new Uint8Array(memory.buffer,ptr,live.length).set(live);
  const count=bind();
  if(!count||count>=65535)throw Error('Invalid People Live cage');
  if(contacts.length&&count*8!==contacts.length)throw Error('Wrong People contact surface');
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
  function sample(dt){
    new Float32Array(memory.buffer,local,input.length).set(input);
    const output=step&&Number.isFinite(dt)?step(dt):solve();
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
  function movement(){
    const ptr=motion?.();
    if(!ptr)return;
    const [lagM,speedMps,slipM,rmsSlipM,shortening,substeps]=new Float32Array(memory.buffer,ptr,6);
    return {lagM,speedMps,slipM,rmsSlipM,shortening,substeps};
  }
  const commands=new Float64Array(8);
  function setEffort(side,squeeze,kg,elbow,shoulder){
    if(!effort)return false;
    const i=side*4;
    if(commands[i]===squeeze&&commands[i+1]===kg&&commands[i+2]===elbow&&commands[i+3]===shoulder)return false;
    commands[i]=squeeze;commands[i+1]=kg;commands[i+2]=elbow;commands[i+3]=shoulder;
    effort(side,squeeze,kg,elbow,shoulder);
    return true;
  }
  function loads(){
    const ptr=load_metrics?.();
    if(!ptr)return;
    return ['left','right'].map((side,i)=>{
      const [grip,elbow,shoulder,shortening,radialM,columns]=new Float32Array(memory.buffer,ptr+24*i,6);
      const [squeeze,massKg,elbowNm,shoulderNm]=commands.subarray(i*4,i*4+4);
      return {side,squeeze,massKg,elbowNm,shoulderNm,grip,elbow,shoulder,shortening,radialM,columns};
    });
  }
  return {input,sample,setEffort,loads,links,count,height,positionHash,volume,live,contacts,movement,dynamic:!!step};
}

export function bindAnatomy(gltf,{wasm,data,contacts=true,refine=true}){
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
  if(refine)for(const [i,m] of meshes.entries()){
    if(m.material.name==='body'&&m.material.userData.this?.skinProfile?.version===1)
      solver.links[i]=refinePads(m,solver.links[i]);
  }
  const slide=fitFolds(meshes,solver,linkDelta);
  const texture=new DataTexture(solver.sample(),256,solver.height,RGBAFormat,FloatType);
  texture.needsUpdate=true;
  for(const [i,mesh] of meshes.entries())
    mesh.geometry.setAttribute('liveLink',new BufferAttribute(solver.links[i],4));
  const skin=meshes.find(m=>m.material.name==='body');
  const joints=skin&&bindJointPatch(skin,linkDelta);
  // Share the original contact surface. A sleeve can hide the entire
  // upper arm on the render mesh, without changing its anatomy.
  const reference=skin&&solver.contacts.length?referenceSurface(solver):undefined;
  const arms=reference&&bindArmSections(skin,reference);
  const cloth=contacts?bindContacts(meshes,solver,reference):undefined;
  const fingers=bindFingerProjection(skin,linkDelta);
  const decorated=new Set(),added=[];
  for(const [i,mesh] of meshes.entries()){
    const link=solver.links[i],{clothContact:offset,fingerOffset,jointOffset,jointTurn}=mesh.geometry.attributes;
    for(const key of ['customDepthMaterial','customDistanceMaterial']){
      if(mesh[key])continue;
      mesh[key]=key==='customDepthMaterial'?new MeshDepthMaterial({depthPacking:RGBADepthPacking}):new MeshDistanceMaterial();
      added.push(mesh[key]);
    }
    for(const material of [mesh.material,mesh.customDepthMaterial,mesh.customDistanceMaterial]){
      if(decorated.has(material))continue;
      dress(material,texture,material===mesh.material,!!offset,!!fingerOffset,!!jointOffset,!!jointTurn,!!mesh.geometry.attributes.knitNormal);
      decorated.add(material);
    }
    // CPU probes and raycasts use precisely the same interpolated offsets.
    const delta=mesh.position.clone();
    mesh.getVertexPosition=function(index,out){
      Mesh.prototype.getVertexPosition.call(this,index,out);
      out.add(linkDelta(link,index,texture.image.data,0,delta));
      this.applyBoneTransform(index,out);
      if(offset)out.add(delta.fromBufferAttribute(offset,index));
      if(jointOffset)out.add(delta.fromBufferAttribute(jointOffset,index));
      if(fingerOffset)out.add(delta.fromBufferAttribute(fingerOffset,index));
      return out;
    };
  }
  let last=-Infinity;
  const elbow=bones.find(b=>b.name==='RightForeArm'),shoulder=bones.find(b=>b.name==='RightArm');
  function update(seconds,interval=0,action={},socket){
    // Distant pedestrians can hold the pre-skinning correction between
    // samples. Cloth follows the tissue clock. The skeleton and foot
    // placement still run every visible frame.
    if(seconds>last&&seconds-last<interval-1e-6){
      // A held tissue sample still follows the moving bones. The finger
      // projection is in posed space, so it must follow them as well.
      fingers?.update(texture.image.data);
      return;
    }
    // Gravity is vertical in world space. Only the horizontal lever
    // arm contributes to |r x mg|, even after turning the character.
    const squeeze=Number.isFinite(action.squeeze)?Math.min(1,Math.max(0,action.squeeze)):0;
    const kg=socket&&elbow&&shoulder?toolMass(action.tool,action.massKg):0;
    let e=0,s=0;
    if(kg){
      const m=socket.matrixWorld.elements,cy=action.tool==='weight'?-.008:action.tool==='mic'?.036:.024;
      const x=m[12]+cy*m[4],z=m[14]+cy*m[6];
      const torque=p=>kg*9.80665*Math.hypot(x-p[12],z-p[14]);
      e=torque(elbow.matrixWorld.elements);s=torque(shoulder.matrixWorld.elements);
    }
    let changed=solver.setEffort(0,action.side==='right'?0:squeeze,0,0,0);
    changed=solver.setEffort(1,action.tool||action.side==='left'?0:squeeze,kg,e,s)||changed;
    for(let i=0;i<bones.length;i++){
      const q=bones[i].quaternion,k=i*4,t=solver.input;
      if(Math.abs(q.x-t[k])+Math.abs(q.y-t[k+1])+Math.abs(q.z-t[k+2])+Math.abs(q.w-t[k+3])<1e-7)continue;
      q.toArray(t,k);
      changed=true;
    }
    if(!changed&&(!solver.dynamic||seconds===last))return;
    const dt=seconds-last;
    texture.image.data=solver.sample(dt>0&&dt<=.25?dt:0);
    if(arms)texture.image.data=arms(texture.image.data);
    slide?.(texture.image.data);
    joints?.update(texture.image.data);
    cloth?.update(texture.image.data);
    fingers?.update(texture.image.data);
    last=seconds;
    texture.needsUpdate=true;
  }
  return {count:solver.count,loads:solver.loads,volume:solver.volume,movement:solver.movement,contacts:cloth?.reports,hands:fingers?.reports,update,dispose(){
    fingers?.dispose();
    cloth?.dispose();
    joints?.dispose();
    for(const mesh of meshes){delete mesh.getVertexPosition;mesh.geometry.deleteAttribute('liveLink');}
    for(const material of added)material.dispose();
    texture.dispose();
  }};
}
