import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Texture,ShaderLib,Group,Mesh} from 'three';
import {readDetail,attachDetail} from '../presentation/people-detail.js';
import {nailOptics,plateMaterial} from '../presentation/people-keratin.js';
import {lightPeople} from '../examples/descent/people-light.js';
import {readSkinDetail} from '../examples/descent/district-page.mjs';
import {join} from 'node:path';

const sizes=[2048,2048,1024,1024,1024,512,2048,2048,1024];
// SOF headers only. A stubbed decoder exercises the lifetime of a detail
// load, including the case where a pedestrian leaves mid-frame.
function header(){
  const u32=n=>{const b=Buffer.alloc(4);b.writeUInt32LE(n);return b;};
  return Buffer.concat([Buffer.from('NHD1'),u32(2166136261),u32(49),...sizes.map(n=>{
    const d=n/256;
    const jpeg=Buffer.from([255,216,255,192,0,11,8,d,0,d,0,1,1,17,0,255,217]);
    return Buffer.concat([u32(jpeg.length),jpeg]);
  })]);
}

function stand(){
  const group=new Group(),maps=[],retired=[],fresh=[];
  for(const name of ['body','head','face']){
    const mesh=new Mesh(),m=mesh.material;
    m.name=name;
    m.userData.this={skinProfile:{seed:49}};
    for(const slot of ['map','normalMap','aoMap']){
      const texture=new Texture({width:384,close:()=>retired.push(name)});
      maps.push(texture);
      m[slot]=texture;
    }
    m.roughnessMap=m.aoMap;
    group.add(mesh);
  }
  const actor={group,dispose(){for(const texture of maps)texture.image.close();}};
  let count=0;
  const decode=async(blob,options)=>{
    assert.equal(options.colorSpaceConversion,'none');
    assert.equal(options.imageOrientation,'none');
    assert.equal(blob.type,'image/jpeg');
    const width=sizes[count++];
    return {width,height:width,close:()=>fresh.push(width)};
  };
  return {actor,maps,decode,retired,fresh};
}

test('detail respects the original GLB, nine chart dimensions and exact length',()=>{
  const bytes=header();
  assert.equal(readDetail(bytes,new Uint8Array()).images.length,9);
  assert.throws(()=>readDetail(bytes,new Uint8Array([0])),/Mismatched/);
  assert.throws(()=>readDetail(Buffer.concat([bytes,Buffer.from([0])])),/Trailing/);
  for(const n of [0,11,13,16,19,152,bytes.length-1])assert.throws(()=>readDetail(bytes.subarray(0,n)));
  bytes[23]=77;
  assert.throws(()=>readDetail(bytes),/image/);
});

test('one atomic upgrade preserves existing textures and releases each image once',async()=>{
  const {actor,maps,decode,retired,fresh}=stand();
  const ticket=attachDetail(actor,header(),decode);
  assert.equal(ticket.state,'idle');
  const a=ticket.request();
  assert.equal(a,ticket.request());
  assert.equal(retired.length,0);
  assert.ok(await a);
  assert.equal(ticket.state,'ready');
  assert.deepEqual(maps.map(m=>m.image.width),sizes);
  assert.equal(retired.length,9);
  assert.equal(fresh.length,0);
  actor.dispose();
  assert.equal(fresh.length,9);
});
test('leaving during decoding never installs a late bitmap',async()=>{
  const {actor,decode,retired,fresh}=stand();
  const ticket=attachDetail(actor,header(),decode);
  const a=ticket.request();
  actor.dispose();
  assert.equal(await a,false);
  assert.equal(ticket.state,'disposed');
  assert.equal(retired.length,9);
  assert.equal(fresh.length,1);
});
test('a late profile mismatch leaves every compact map intact',async()=>{
  const {actor,maps,decode,retired,fresh}=stand();
  actor.group.children[0].material.userData.this.skinProfile.seed++;
  const ticket=attachDetail(actor,header(),decode);
  await assert.rejects(ticket.request(),/Incompatible/);
  assert.ok(maps.every(m=>m.image.width===384));
  assert.equal(fresh.length,6);
  assert.equal(retired.length,0);
});

test('keratin two-way return loses blue first and falls with thickness and obliquity',()=>{
  const {ior,extinction}=nailOptics;
  const path=(cosine,thickness)=>thickness/Math.sqrt(1-(1-cosine**2)/ior**2);
  const through=(sun,eye,t)=>extinction.map(k=>Math.exp(-k*(path(sun,t)+path(eye,t))));
  const [r,g,b]=through(1,1,.48);
  assert.ok(1>r&&r>g&&g>b&&b>0);
  assert.ok(through(1,1,.71)[0]<r&&through(.1,1,.48)[0]<r);
  assert.deepEqual(through(.5,.2,.4),through(.2,.5,.4));
  const group=new Group(),nail=new Mesh(undefined,plateMaterial(new Texture()));
  group.add(nail);
  lightPeople(group,{uniforms:{}},{});
  const shader={...ShaderLib.physical,uniforms:{}};
  nail.material.onBeforeCompile(shader);
  for(const name of ['dayBeam','nailDirect','nailLayer','nailTau','nailNormal'])
    assert.ok(shader.fragmentShader.includes(name),name);
  assert.ok(shader.vertexShader.includes('wallMm=plateDepth'));
  assert.ok(!shader.fragmentShader.includes('vNormal'));
  nail.material.dispose();
});
test('street companions belong to their actual exports',t=>{
  const dir=process.env.THIS_3D_ANATOMY_DIR;
  if(!dir||!readSkinDetail(join(dir,'scene.glb')))return t.skip('No optional street atlases');
  for(const prefix of ['','variante']){
    const detail=readSkinDetail(join(dir,prefix,'scene.glb'));
    if(detail)assert.equal(readDetail(detail).images.length,9);
  }
});

test('native street curves retain submillimetre precision after unaligned JPEG blocks',async()=>{
  const {createPeopleHair}=await import('../presentation/people-hair.js');
  const {PerspectiveCamera}=await import('three');
  const bytes=header();
  bytes.write('NHD2');
  const prefix=Buffer.alloc(4);
  prefix.writeUInt32LE(2);
  function set(nodes){
    const block=Buffer.alloc(28+8*nodes+4);
    block.writeUInt32LE(nodes);
    block.writeUInt32LE(1,4);
    [-.14,1.4,-.17,.54,2.4].forEach((value,i)=>block.writeFloatLE(value,8+4*i));
    block.writeUInt16LE(57131,28);
    block.fill(146,28+8*nodes);
    return block;
  }
  const long=set(20),short=set(5);
  const packet=Buffer.concat([bytes,prefix,long,short]);
  const {groups}=readDetail(packet,new Uint8Array());
  assert.equal(groups[0].points.byteOffset%2,1);
  assert.deepEqual(groups.map(g=>g.noeuds),[20,5]);
  for(const [offset,value] of [[0,3],[4,21],[8,18001],[12,0x7f800000],[24,0],[28,0],[4+long.length,20]]){
    const bad=Buffer.from(packet);
    bad.writeUInt32LE(value,bytes.length+offset);
    assert.throws(()=>readDetail(bad),/hair/);
  }
  assert.throws(()=>readDetail(packet.subarray(0,-1)),/Truncated/);
  const scene=new Group(),head=new Group(),hair=new Mesh();
  head.name='Head';hair.name='hair';scene.add(head);head.add(hair);
  const rig=createPeopleHair({scene},undefined,groups);
  await rig.ready;
  const camera=new PerspectiveCamera(38,1,.05,30);
  camera.position.z=.45;
  rig.update(camera,800);
  const curves=head.getObjectByName('People strands 20');
  assert.equal(curves.material.uniforms.curves.value.image.data[0],57131);
  assert.equal(curves.geometry.attributes.dye.array[0],146);
  assert.equal(hair.visible,false);
  assert.equal(head.getObjectByName('People strands 5').visible,true);
  camera.position.z=12;rig.update(camera,800);
  assert.equal(hair.visible,true);
  assert.equal(curves.visible,false);
  rig.dispose();
  assert.equal(head.children.length,1);
});
