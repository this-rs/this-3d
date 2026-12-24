import {ASSET_LIMITS, inspectLocalGlb} from '../src/asset-catalog.js';

const fail=message=>{throw new TypeError('Mesh asset: '+message);};
const align4=n=>Math.ceil(n/4)*4;
const finite32=x=>typeof x==='number'&&Number.isFinite(Math.fround(x));
const vec=(v,n)=>Array.isArray(v)&&v.length===n&&Array.from(v).every(finite32);
const tuple=v=>v.map(x=>Math.fround(x)||0);
const {vertices:MAX_VERTICES,triangles:MAX_TRIANGLES,bytes:MAX_BYTES}=ASSET_LIMITS;
const MAX_GROUPS=128;
const ownKeys=(value,allowed)=>value!==null&&typeof value==='object'&&
  Object.keys(value).every(key=>allowed.includes(key));
const meshKeys=['positions','faces','colors'],faceKeys=['vertices','uv','material','normals'];
function getColors(colors,count){
  if(colors===undefined)return undefined;
  if(!Array.isArray(colors)||colors.length!==count)fail('invalid vertex color count');
  return Array.from(colors,c=>{
    if(!vec(c,4)||c.some(x=>x<0||x>1))fail('invalid linear RGBA vertex color');
    return tuple(c);
  });
}
function getNormal(v){
  if(!vec(v,3))fail('invalid authored normal');
  const len=Math.hypot(...v);
  if(!len)fail('zero authored normal');
  return tuple(v.map(x=>x/len));
}
function getFace(face,positions){
  const ix=face?.vertices;
  if(!ownKeys(face,faceKeys))fail('unsupported face fields');
  if(!Array.isArray(ix)||ix.length!==3||
     !Array.from(ix).every(i=>Number.isSafeInteger(i)&&i>=0&&i<positions.length)||
     new Set(ix).size!==3)fail('invalid triangle indices');
  const uv=face.uv;
  if(uv!==undefined&&(!Array.isArray(uv)||uv.length!==3||
     !Array.from(uv).every(v=>vec(v,2))))fail('invalid triangle UVs');
  const material=face.material===undefined?0:face.material;
  if(!Number.isSafeInteger(material)||material<0||material>0xffffffff)fail('invalid material slot');
  const [a,b,c]=ix.map(i=>positions[i]);
  const [x,y,z]=b.map((v,k)=>v-a[k]), [u,v,w]=c.map((v,k)=>v-a[k]);
  const normal=[y*w-z*v,z*u-x*w,x*v-y*u];
  if(!normal.some(Boolean))fail('triangle degenerates at float32 precision');
  const authored=face.normals;
  if(authored!==undefined&&(!Array.isArray(authored)||authored.length!==3))fail('invalid corner normals');
  return {ix,uv,material,normal,authored:authored===undefined?undefined:Array.from(authored,getNormal)};
}

// Requests for the Rust editor (`editMesh` in WASM, or the `mesh-edit` binary). These only build
// the JSON; they own no mesh and publish nothing. Operations are served by the engine:
// send `{kind:'operations'}` to list them (name, family, fields, help).
const MAX_STACK=64;
export function meshEditRequest(operation,{mesh,limits}={}){
  if(operation===null||typeof operation!=='object'||typeof operation.kind!=='string')fail('operation.kind is required');
  try{return JSON.stringify({version:1,...(mesh===undefined?{}:{mesh}),operation,...(limits===undefined?{}:{limits})});}
  catch(cause){throw new TypeError('Mesh asset: this is nothing that a request can say',{cause});}
}
// A stack of at most 64 `{op, select?, ...}` operations, from a shape or from `mesh`.
export function applyStackRequest(ops,{mesh,dryRun=false,limits}={}){
  if(!Array.isArray(ops)||ops.length<1||ops.length>MAX_STACK)fail('a stack has 1 to '+MAX_STACK+' operations');
  if(!ops.every(op=>op!==null&&typeof op==='object'&&typeof op.op==='string'))fail('each stack operation needs a string "op"');
  return meshEditRequest({kind:'apply_stack',ops,...(dryRun?{dry_run:true}:{})},{mesh,limits});
}
// Turns an editor document (polygons, sharp edges, attributes) into the triangle mesh and Loop
// creases the cook takes. Polygons must be triangulated first: {op:'triangulate'}.
export function toStaticMesh(document){
  if(document===null||typeof document!=='object'||!Array.isArray(document.positions)||!Array.isArray(document.faces))fail('not a mesh document');
  const authored=document.normals;
  if(authored!==undefined&&(!Array.isArray(authored)||authored.length!==document.faces.length))fail('invalid authored normal count');
  const faces=Array.from(document.faces,(face,i)=>{
    if(!Array.isArray(face?.vertices)||face.vertices.length!==3)fail('non-triangle face: run {op:"triangulate"} first');
    const out={vertices:face.vertices};
    if(face.uv!==undefined)out.uv=face.uv;
    if(face.material!==undefined)out.material=face.material;
    if(authored!==undefined){
      if(!Array.isArray(authored[i]))fail('invalid authored face normals');
      out.normals=authored[i];
    }
    return out;
  });
  const sharp=document.sharp_edges??[];
  if(!Array.isArray(sharp)||!sharp.every(Array.isArray))fail('invalid sharp edges');
  const creases=sharp.map(([a,b])=>[a,b]);
  return {mesh:{positions:document.positions,faces,...(document.colors===undefined?{}:{colors:document.colors})},creases};
}

// Host-only static cook. CCW faces in metres, Y-up, per-corner UVs. No URI,
// implicit conversion to collider, network or scene mutation.
export function cookStaticMeshGlb(mesh,{creases=[]}={}){return cook(splitShadingFans(mesh,creases));}

function cook(mesh,globalNormals){
  if(!ownKeys(mesh,meshKeys))fail('unsupported mesh fields');
  const vertices=mesh.positions, faces=mesh.faces;
  if(!Array.isArray(vertices)||vertices.length<3||vertices.length>MAX_VERTICES||
     !Array.isArray(faces)||faces.length<1||faces.length>MAX_TRIANGLES)fail('source geometry budget or shape');
  const positions=Array.from(vertices,v=>{
    if(!vec(v,3))fail('invalid position');
    return tuple(v);
  });
  const normals=globalNormals??new Float64Array(positions.length*3);
  const colors=getColors(mesh.colors,positions.length);
  const groups=new Map();
  let packedVertices=0;
  let attributeBytes=0;
  for(const face of faces){
    const {ix,uv,material,normal,authored}=getFace(face,positions);
    if(!groups.has(material)){
      if(groups.size===MAX_GROUPS)fail('material budget');
      groups.set(material,{material,keys:new Map(),corners:[],indices:[],textured:uv!==undefined});
    }
    const group=groups.get(material);
    if(group.textured!==(uv!==undefined))fail('mixed UV presence in a material slot');
    for(let k=0;k<3;k++){
      const i=ix[k], tex=uv===undefined?undefined:tuple(uv[k]);
      if(!globalNormals)for(let j=0;j<3;j++)normals[i*3+j]+=normal[j];
      const cornerNormal=authored?.[k];
      const key=i+'/'+(tex?.join(',')??'')+'/'+(cornerNormal?.join(',')??'');
      let packed=group.keys.get(key);
      if(packed===undefined){
        if(++packedVertices>MAX_VERTICES)fail('expanded vertex budget');
        attributeBytes+=(tex===undefined?24:32)+(colors===undefined?0:16);
        packed=group.corners.length;
        group.keys.set(key,packed);group.corners.push({i,tex,cornerNormal});
      }
      group.indices.push(packed);
    }
  }

  const bufferViews=[],accessors=[],writers=[], primitives=[],materials=[];
  let binLength=0;
  function channel(count,components,componentType,target,write,bounds){
    const length=count*components*(componentType===5123?2:4);
    const bufferView=bufferViews.length, byteOffset=binLength;
    binLength+=align4(length);
    bufferViews.push({buffer:0,byteOffset,byteLength:length,target});
    const type=['','SCALAR','VEC2','VEC3','VEC4'][components];
    const index=accessors.length;
    accessors.push({bufferView,componentType,count,type,...bounds});
    writers.push((data,start)=>write(data,start+byteOffset));
    return index;
  }
  for(const {material,corners,indices,textured} of [...groups.values()].sort((a,b)=>a.material-b.material)){
    const count=corners.length;
    const min=[Infinity,Infinity,Infinity], max=[-Infinity,-Infinity,-Infinity];
    for(const {i} of corners) for(let k=0;k<3;k++){
      min[k]=Math.min(min[k],positions[i][k]);max[k]=Math.max(max[k],positions[i][k]);
    }
    const floats=(components,get,bounds)=>channel(count,components,5126,34962,(view,offset)=>{
      for(const corner of corners){
        const values=get(corner);
        for(let i=0;i<components;i++,offset+=4)view.setFloat32(offset,values[i],true);
      }
    },bounds);
    const attributes={
      POSITION:floats(3,({i})=>positions[i],{min,max}),
      NORMAL:floats(3,({i,cornerNormal})=>{
        if(cornerNormal!==undefined)return cornerNormal;
        const a=normals[i*3],b=normals[i*3+1],c=normals[i*3+2],len=Math.hypot(a,b,c);
        if(!len)fail('vertex normal cancels; split the opposed faces into separate vertices');
        return [a/len,b/len,c/len];
      }),
    };
    if(textured)attributes.TEXCOORD_0=floats(2,({tex})=>tex);
    if(colors!==undefined)attributes.COLOR_0=floats(4,({i})=>colors[i]);
    // glTF reserves the maximum value of each unsigned index format.
    const short=count<=65535;
    const index=channel(indices.length,1,short?5123:5125,34963,(view,offset)=>{
      for(const n of indices){
        if(short){view.setUint16(offset,n,true);offset+=2;}
        else{view.setUint32(offset,n,true);offset+=4;}
      }
    });
    primitives.push({attributes,indices:index,material:materials.length,mode:4});
    materials.push({name:'slot-'+material,pbrMetallicRoughness:{metallicFactor:0,roughnessFactor:1}});
  }
  const doc={
    asset:{version:'2.0'},scene:0,scenes:[{nodes:[0]}],nodes:[{mesh:0}],
    meshes:[{primitives}],materials,buffers:[{byteLength:binLength}],bufferViews,accessors,
  };
  const json=new TextEncoder().encode(JSON.stringify(doc));
  const jsonLength=align4(json.length),binStart=28+jsonLength,total=binStart+binLength;
  if(jsonLength>ASSET_LIMITS.jsonBytes||total>MAX_BYTES||
     attributeBytes+faces.length*3*4>ASSET_LIMITS.decodedBytes)fail('packed byte budget');
  const bytes=new Uint8Array(total),view=new DataView(bytes.buffer);
  for(const [offset,value] of [[0,0x46546c67],[4,2],[8,total],[12,jsonLength],[16,0x4e4f534a],
    [20+jsonLength,binLength],[24+jsonLength,0x004e4942]])view.setUint32(offset,value,true);
  bytes.fill(0x20,20,20+jsonLength);bytes.set(json,20);
  for(const write of writers)write(view,binStart);
  inspectLocalGlb(bytes);
  return bytes;
}


const MAX_SOURCE=240_000;
const MAX_FACE_BAND=Math.floor(MAX_VERTICES/3);

// Connected corner fans. Shared indices smooth only across oppositely wound,
// manifold edges not named by the author. UVs, slots and triangle order stay intact.
function splitShadingFans(mesh,creases){
  if(!Array.isArray(creases))fail('invalid crease list');
  if(creases.length===0)return mesh;
  if(!ownKeys(mesh,meshKeys))fail('unsupported mesh fields');
  const {positions:vertices,faces}=mesh;
  if(!Array.isArray(vertices)||vertices.length<3||vertices.length>MAX_SOURCE||
     !Array.isArray(faces)||faces.length<1||faces.length>MAX_SOURCE||
     creases.length>faces.length*3)fail('crease source geometry budget or shape');
  const positions=Array.from(vertices,v=>{
    if(!vec(v,3))fail('invalid position');
    return tuple(v);
  });
  const colors=getColors(mesh.colors,positions.length);
  const count=positions.length, edge=(a,b)=>Math.min(a,b)*count+Math.max(a,b);
  const sharp=new Set();
  for(const pair of creases){
    if(!Array.isArray(pair)||pair.length!==2||
       !Array.from(pair).every(i=>Number.isSafeInteger(i)&&i>=0&&i<count)||
       pair[0]===pair[1])fail('invalid crease edge');
    const key=edge(...pair);
    if(sharp.has(key))fail('duplicate crease edge');
    sharp.add(key);
  }
  const parents=Int32Array.from({length:3*faces.length},(_,i)=>i);
  const root=i=>{
    while(parents[i]!==i){parents[i]=parents[parents[i]];i=parents[i];}
    return i;
  };
  const join=(a,b)=>{a=root(a);b=root(b);if(a!==b)parents[Math.max(a,b)]=Math.min(a,b);};
  const edges=new Map();
  faces.forEach((face,f)=>{
    const {ix}=getFace(face,positions);
    for(let i=0;i<3;i++){
      const j=(i+1)%3,a=ix[i],b=ix[j],key=edge(a,b), first=edges.get(key);
      if(first===null)fail('non-manifold crease topology');
      if(first===undefined){edges.set(key,[a,f*3+i,f*3+j]);continue;}
      if(first[0]!==b)fail('inconsistent winding in crease topology');
      if(!sharp.has(key)){join(first[1],f*3+j);join(first[2],f*3+i);}
      edges.set(key,null);
    }
  });
  for(const key of sharp)if(!edges.has(key))fail('crease is not a mesh edge');
  const byFan=new Map(), firstFan=new Uint8Array(count);
  const split=faces.map((face,f)=>({...face,vertices:face.vertices.map((i,k)=>{
    const fan=root(f*3+k);
    if(!byFan.has(fan)){
      if(!firstFan[i]){firstFan[i]=1;byFan.set(fan,i);}
      else{
        if(positions.length===MAX_SOURCE)fail('crease source vertex budget');
        byFan.set(fan,positions.length);positions.push(positions[i]);colors?.push(colors[i]);
      }
    }
    return byFan.get(fan);
  })}));
  return {positions,faces:split,...(colors===undefined?{}:{colors})};
}



// Stable face-order partitions, not a spatial scheduler. Compute normals from
// all incident faces before splitting so partition boundaries do not become
// lighting seams. Host still admits the whole bundle under its scene budget.
export function cookStaticMeshGlbParts(mesh,{facesPerPart=MAX_FACE_BAND,creases=[]}={}){
  mesh=splitShadingFans(mesh,creases);
  if(!ownKeys(mesh,meshKeys))fail('unsupported mesh fields');
  const vertices=mesh.positions, faces=mesh.faces;
  if(!Array.isArray(vertices)||vertices.length<3||vertices.length>MAX_SOURCE||
     !Array.isArray(faces)||faces.length<1||faces.length>MAX_SOURCE)
    fail('partition source geometry budget or shape');
  if(!Number.isInteger(facesPerPart)||facesPerPart<1||facesPerPart>MAX_FACE_BAND||
     Math.ceil(faces.length/facesPerPart)>32)fail('partition count or size budget');
  const positions=Array.from(vertices,v=>{
    if(!vec(v,3))fail('invalid position');
    return tuple(v);
  });
  const normals=new Float64Array(positions.length*3);
  const colors=getColors(mesh.colors,positions.length);
  const materials=new Map();
  for(const face of faces){
    const {ix,uv,material,normal}=getFace(face,positions), textured=uv!==undefined;
    if(materials.has(material)&&materials.get(material)!==textured)fail('mixed UV presence in a material slot');
    materials.set(material,textured);
    if(materials.size>MAX_GROUPS)fail('material budget');
    for(const i of ix)for(let j=0;j<3;j++)normals[i*3+j]+=normal[j];
  }
  const parts=[];
  let bytes=0;
  for(let start=0;start<faces.length;start+=facesPerPart){
    const idx=new Map(), partPositions=[], partNormals=[], partColors=colors===undefined?undefined:[];
    const partFaces=faces.slice(start,start+facesPerPart).map(face=>({
      ...face,
      vertices:face.vertices.map(i=>{
        if(!idx.has(i)){
          idx.set(i,partPositions.length);
          partPositions.push(positions[i]);
          if(partColors!==undefined)partColors.push(colors[i]);
          for(let k=0;k<3;k++)partNormals.push(normals[i*3+k]);
        }
        return idx.get(i);
      }),
    }));
    const part=cook({positions:partPositions,faces:partFaces,...(partColors===undefined?{}:{colors:partColors})},partNormals);
    bytes+=part.byteLength;
    if(bytes>ASSET_LIMITS.catalogBytes)fail('partition bundle byte budget');
    parts.push(part);
  }
  return parts;
}
