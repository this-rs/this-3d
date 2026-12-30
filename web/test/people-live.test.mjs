import {test} from 'node:test';
import {equal,deepEqual,match,ok,rejects,throws} from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {FloatType,Mesh,PerspectiveCamera,ShaderLib,Vector3} from 'three';
import {readAnatomy,linkDelta,liveSolver} from '../presentation/people-live.js';
import {createPeopleLead} from '../presentation/people-lead.js';

function packet(overrides={}){
  const metadata={vertices:[1,2],positionHash:42,liveBytes:25,...overrides};
  const json=JSON.stringify(metadata);
  const bytes=Buffer.alloc(8+Math.ceil(json.length/4)*4+28+24);
  bytes.write('NAD1');
  const length=Math.ceil(json.length/4)*4;
  bytes.writeUInt32LE(length,4);
  bytes.write(json.padEnd(length),8);
  bytes.write('THISLIV1',8+length);
  bytes.writeUInt16LE(11,8+length+28);
  bytes.writeUInt16LE(22,8+length+36);
  return bytes;
}

test('NAD1 separates aligned primitive links from the unpadded Live payload',()=>{
  const bytes=packet(),container=Buffer.concat([Buffer.of(0),bytes]);
  for(const input of [bytes,container.subarray(1),new Uint8Array(container).subarray(1)]){
    const {links,positionHash,live}=readAnatomy(input);
    equal(positionHash,42);
    equal(live.length,25);
    equal(new TextDecoder().decode(live.subarray(0,8)),'THISLIV1');
    deepEqual(links.map(a=>[a.length,a[0]]),[[4,11],[8,22]]);
  }
});

test('reject malformed headers, impossible primitive counts and truncated link arrays',()=>{
  const bytes=packet();
  for(const invalid of [null,bytes.buffer,bytes.subarray(0,21),bytes.subarray(0,-1),
    Buffer.concat([bytes,Buffer.of(0)]),packet({vertices:[]}),packet({vertices:[-2,5]}),
    packet({vertices:[1.5,1.5]}),packet({liveBytes:23}),packet({positionHash:5.1})])
    throws(()=>readAnatomy(invalid),/anatomy/i);
  for(const offset of [0,4]){
    const broken=Buffer.from(bytes);
    broken.writeUInt32LE(0xffffffff,offset);
    throws(()=>readAnatomy(broken),/header/i);
  }
});

test('the first two weights occupy the low and high byte, with separate normal texels',()=>{
  const values=new Float32Array([
    1,0,0,0, 0,7,0,0, 0,2,0,0, 0,0,9,0, 0,0,3,0, 6,0,0,0,
  ]);
  const links=new Uint16Array([65535,65535,65535,0, 0,1,2,51|(102<<8)]);
  const out=new Vector3(1,2,3);
  equal(linkDelta(links,0,values,0,out),out);
  equal(out.lengthSq(),0);
  ok(linkDelta(links,1,values,0,out).distanceTo(new Vector3(.2,.8,1.2))<1e-12);
  ok(linkDelta(links,1,values,4,out).distanceTo(new Vector3(2.4,1.4,3.6))<1e-12);
});

const dir=process.env.THIS_3D_ANATOMY_DIR;
const load=name=>readFileSync(join(dir,name));
const wasm=dir&&new WebAssembly.Module(load('people-live.wasm'));
const anatomy=name=>({wasm,data:load(name+'.anatomy.bin')});
const report=name=>JSON.parse(load(name+'.anatomy.json')).native;
const names=['lead','scene','variante/scene'];

for(const name of names)test(name+' reproduces native cage, normals and skin and cloth links',{skip:!dir},t=>{
  const {data}=anatomy(name);
  const {reference,points,liveBytes,positionHash,parts,volume}=report(name);
  const decoded=readAnatomy(data);
  equal(decoded.live.length,liveBytes);
  equal(decoded.positionHash,positionHash);
  deepEqual(decoded.links.map(link=>link.length/4),parts.map(part=>part.vertices));
  const solver=liveSolver(wasm,data);
  equal(solver.count,points);
  equal(solver.height,Math.ceil(points/128));
  equal(solver.positionHash,positionHash);
  equal(solver.input.length,53*4);
  ok(solver.input.every((v,i)=>v===Number(i%4===3)));
  const still=solver.sample();
  equal(still.length,solver.height*256*4);
  ok(still.every(x=>x===0));
  equal(reference.turns.length,53);
  solver.input.set(reference.turns.flat());
  const values=solver.sample();
  ok(values.every(Number.isFinite));
  if(volume){
    const stats=solver.volume();
    equal(stats.columns,volume.columns);
    deepEqual(stats.tetrahedra,volume.tetrahedra);
    ok(stats.minSignedRatio>.25);
    ok(stats.meanRelativeError.every(e=>e<.04));
    ok(Math.abs(stats.maxOffsetM-volume.maxOffsetM)<1e-6);
  }else equal(solver.volume(),undefined);
  ok(values.some(x=>x!==0));
  ok(values.subarray(points*8).every(x=>x===0));
  ok(values.every((x,i)=>i%4!==3||x===0));

  let error=0;
  function compare(actual,expected){
    equal(expected.length,6);
    for(let i=0;i<6;i++)error=Math.max(error,Math.abs(actual[i]-expected[i]));
  }
  ok(reference.samples.length>0);
  for(const {index,delta} of reference.samples)
    compare([0,1,2,4,5,6].map(k=>values[8*index+k]),delta);
  equal(reference.linked.length,parts.length);
  for(const {primitive,vertex,link,delta} of reference.linked){
    const map=solver.links[primitive],out=new Vector3();
    deepEqual([...map.subarray(4*vertex,4*vertex+4)],link);
    compare([0,4].flatMap(k=>linkDelta(map,vertex,values,k,out).toArray()),delta);
  }
  t.diagnostic('maximum absolute error '+error);
  ok(error<1e-6);
  solver.input[0]=NaN;
  throws(()=>solver.sample(),/solve/i);
  solver.input.set(Array.from({length:53*4},(_,i)=>Number(i%4===3)));
  ok(solver.sample().every(x=>x===0));
});

test('invalid cage and impossible vertex weights are rejected before sampling',{skip:!dir},()=>{
  const {data}=anatomy('lead');
  const corrupt=Buffer.from(data);
  readAnatomy(corrupt).live[0]=0;
  throws(()=>liveSolver(wasm,corrupt),/cage/i);
  for(const [index,x] of [[1,report('lead').points],[2,65535],[3,0xffff]]){
    const bad=Buffer.from(data),link=readAnatomy(bad).links[0];
    link[0]=0;
    link[index]=x;
    throws(()=>liveSolver(wasm,bad),/binding/i);
  }
});

test('the lead rejects wrong companions and shares native deformation with raycasts and shadow passes',
  {skip:!dir},async t=>{
    const old={self:globalThis.self,createImageBitmap:globalThis.createImageBitmap};
    Object.assign(globalThis,{self:globalThis,createImageBitmap:async()=>({width:8,height:8,close(){}})});
    t.after(()=>Object.assign(globalThis,old));
    const bytes=load('lead.glb');
    await rejects(createPeopleLead(bytes,{anatomy:anatomy('scene')}),/wrong People Live/i);
    const wrong=anatomy('lead'),hash=String(report('lead').positionHash);
    const at=wrong.data.indexOf(hash);
    ok(at>=8);
    wrong.data[at+hash.length-1]^=1;
    await rejects(createPeopleLead(bytes,{anatomy:wrong}),/different body/i);

    const actor=await createPeopleLead(bytes,{anatomy:anatomy('lead')});
    t.after(()=>actor.dispose());
    const {parts,points}=report('lead'),meshes=[];
    equal(actor.anatomyPoints,points);
    actor.group.traverse(m=>{if(m.geometry?.attributes.liveLink)meshes.push(m);});
    deepEqual(meshes.map(m=>m.material.name),parts.map(p=>p.material));
    const camera=new PerspectiveCamera(35,1,.05,30);
    camera.position.set(0,1.3,1.1);
    actor.update(camera,800,.35,undefined,false,{reach:.72});
    let texture;
    for(const mesh of meshes){
      const {liveLink,position}=mesh.geometry.attributes;
      equal(liveLink.count,position.count);
      for(const [material,source] of [[mesh.material,ShaderLib.standard],
        [mesh.customDepthMaterial,ShaderLib.depth],[mesh.customDistanceMaterial,ShaderLib.distance]]){
        const shader={...source,uniforms:{}};
        material.onBeforeCompile(shader);
        texture??=shader.uniforms.livingCage.value;
        equal(shader.uniforms.livingCage.value,texture);
        match(shader.vertexShader,/transformed\+=peopleDelta\(0\);\s*#include <skinning_vertex>/);
        if(mesh.geometry.attributes.jointOffset)
          match(shader.vertexShader,/transformed\+=jointOffset;/);
        if(material===mesh.material&&mesh.geometry.attributes.jointTurn){
          if(mesh.geometry.attributes.knitNormal){
            // Cloth uses the final solved surface, including the last
            // layer contact. The skin still transports the joint turn.
            equal(mesh.geometry.attributes.knitNormal.count,position.count);
            match(shader.vertexShader,/attribute vec3 knitNormal;/);
            match(shader.vertexShader,/objectNormal=normalize\(mix\(knitNormal,objectNormal,/);
          }else match(shader.vertexShader,/jointSwing=cross\(jointTurn,objectNormal\)/);
        }
        if(material===mesh.material)
          match(shader.vertexShader,/objectNormal\+=peopleDelta\(1\);\s*#include <skinnormal_vertex>/);
      }
    }
    equal(texture.type,FloatType);
    equal(texture.image.width,256);
    equal(texture.image.height,Math.ceil(points/128));
    const mesh=meshes[0],links=mesh.geometry.attributes.liveLink.array;
    const delta=new Vector3(),expected=new Vector3(),actual=new Vector3();
    let moved=0;
    for(let i=0;i<links.length/4;i+=41){
      linkDelta(links,i,texture.image.data,0,delta);
      if(delta.lengthSq()<1e-12)continue;
      Mesh.prototype.getVertexPosition.call(mesh,i,expected);
      mesh.applyBoneTransform(i,expected.add(delta));
      const {jointOffset}=mesh.geometry.attributes;
      if(jointOffset)expected.add(delta.fromBufferAttribute(jointOffset,i));
      mesh.getVertexPosition(i,actual);
      ok(actual.distanceTo(expected)<1e-7);
      moved++;
    }
    ok(moved>0);
    const generation=texture.version;
    actor.update(camera,800,.35,undefined,false,{reach:.72});
    equal(texture.version,generation);
    actor.update(camera,800,.7,undefined,false,{reach:.13});
    ok(texture.version>generation);
  });

test('both page layouts share compiled code and select a distinct companion for each pedestrian',async t=>{
  const {embedAnatomy}=await import('../examples/descent/district-page.mjs');
  const {embeddedAnatomy}=await import('../presentation/people-lead.js');
  const original=globalThis.document;
  t.after(()=>{if(original)globalThis.document=original;else delete globalThis.document;});
  const wasm=Buffer.from('0061736d01000000','hex');
  const bodies=[packet(),packet({positionHash:1}),packet({positionHash:2})];
  for(const marker of ['<main>','<!--donnees-->']){
    const source='<body>'+marker+'<script type="module"></script></body>';
    equal(embedAnatomy(source),source);
    const html=embedAnatomy(source,{wasm,bodies});
    const tags=new Map([...html.matchAll(/id="(people-[^"]+)">([^<]+)<\/script>/g)]
      .map(([,id,textContent])=>[id,{textContent}]));
    equal(tags.size,4);
    globalThis.document={getElementById:name=>tags.get(name)};
    const load=await embeddedAnatomy();
    const code=load(0).wasm;
    for(let i=0;i<3;i++){
      const body=load(i);
      equal(body.wasm,code);
      deepEqual(Buffer.from(body.data),bodies[i]);
    }
    throws(()=>load(3),/Missing People Live body/);
    tags.clear();
    equal((await embeddedAnatomy())(0),undefined);
  }
});
