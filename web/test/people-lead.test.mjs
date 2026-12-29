import {test} from 'node:test';
import {deepEqual, equal, match, throws} from 'node:assert/strict';
import * as three from 'three';
import {bakeLeadThickness,embedLead} from '../examples/descent/lead-page.mjs';
import {embeddedBytes,leadDocument} from '../presentation/people-lead.js';

// Exercise the offline boundary independently of the optional 18 MB export.
function fixture(patch={},bin=Buffer.alloc(4)){
  const json=JSON.stringify({buffers:[{byteLength:bin.length}],images:[{bufferView:0}],
    animations:[{name:'rest'}],skins:[{joints:Array.from({length:53},(_,i)=>i)}],
    meshes:[{extras:{this:{meches:[{}]}}}],...patch});
  const size=Math.ceil(json.length/4)*4, data=Buffer.alloc(size+28+bin.length);
  [0x46546c67,2,data.length,size,0x4e4f534a].forEach((value,i)=>data.writeUInt32LE(value,4*i));
  data.write(json.padEnd(size),20);
  data.writeUInt32LE(bin.length,20+size);
  data.writeUInt32LE(0x004e4942,24+size);
  bin.copy(data,28+size);
  return data;
}

test('People is opt-in and embedded with the original notices',()=>{
  const page='<main></main>', data=fixture();
  equal(embedLead(page),page);
  throws(()=>embedLead(page,'model.glb'),/People GLB/);
  throws(()=>embedLead(page,Uint8Array.of(0)),/People GLB/);
  throws(()=>embedLead('',data),/container/);
  equal(bakeLeadThickness(data,three),data);
  const html=embedLead(page,data,three);
  match(html,/ICT-FaceKit/);
  match(html,/<audio id="people-voice" preload="none" src="data:audio\/mpeg;base64,[A-Za-z0-9+/=]+"><\/audio>/);
  match(html,/Apache License/);
  const bytes=embeddedBytes({textContent:html.match(/id="people-lead">([^<]+)/)[1]});
  deepEqual(bytes,new Uint8Array(data));
  equal(leadDocument(bytes).skins[0].joints.length,53);
});

test('reject truncated GLB, external resources and incomplete body profiles before loading',()=>{
  const data=fixture();
  throws(()=>leadDocument(data.subarray(0,12)),/size/);
  throws(()=>leadDocument(data.subarray(0,-2)),/binary/);
  for(const patch of [{images:[{uri:'portrait.jpg'}]},{buffers:[{uri:'other.bin'}]},
    {animations:[]},{skins:[{joints:[0]}]},{meshes:[]}]){
    throws(()=>leadDocument(fixture(patch)),/self-contained/);
  }
});

test('bake the face once, preserving binary offsets and the original export',()=>{
  const slab=new three.BoxGeometry(.04,.04,.005,2,2);
  const chunks=[slab.attributes.position,slab.attributes.normal,slab.index].map(a=>Buffer.from(a.array.buffer));
  let byteOffset=0;
  const bufferViews=chunks.map(({length})=>{
    const view={buffer:0,byteOffset,byteLength:length};
    byteOffset+=length;
    return view;
  });
  const accessors=[0,1].map(bufferView=>({bufferView,type:'VEC3',componentType:5126,count:slab.attributes.position.count}));
  accessors.push({bufferView:2,type:'SCALAR',componentType:5123,count:slab.index.count});
  const meshes=[{extras:{this:{meches:[{}]}},primitives:[0,1].map(material=>({
    material,indices:2,attributes:{POSITION:0,NORMAL:1},
  }))}];
  const bin=Buffer.concat(chunks);
  const create=()=>fixture({meshes,materials:[{name:'head'},{name:'face'}],bufferViews,accessors},bin);
  const raw=create(),baked=bakeLeadThickness(raw,three);
  deepEqual(raw,create());
  equal(bakeLeadThickness(raw),raw);
  equal(bakeLeadThickness(baked,three),baked);
  const doc=leadDocument(baked),start=28+baked.readUInt32LE(12);
  equal(start+doc.buffers[0].byteLength,baked.length);
  deepEqual(baked.subarray(start,start+bin.length),bin);
  const [head,face]=doc.meshes[0].primitives;
  equal(head.attributes._SKINPATH,undefined);
  const a=doc.accessors[face.attributes._SKINPATH];
  deepEqual(a,{bufferView:3,type:'VEC4',componentType:5126,count:slab.attributes.position.count});
  const offset=start+doc.bufferViews[a.bufferView].byteOffset;
  equal(offset%4,0);
  const paths=new Float32Array(baked.buffer,baked.byteOffset+offset,a.count*4);
  equal(paths.some((x,i)=>i%4===3&&x===5),true);
  const html=embedLead('<main>',raw,three);
  deepEqual(Buffer.from(html.match(/id="people-lead">([^<]+)/)[1],'base64'),baked);
  for(const broken of [raw.subarray(0,-1),Buffer.from(raw)]){
    if(broken.length===raw.length)broken.writeUInt16LE(65535,broken.length-2);
    equal(bakeLeadThickness(broken,three),broken);
  }
  bufferViews[0].byteOffset=2;
  const unaligned=create();
  equal(bakeLeadThickness(unaligned,three),unaligned);
});

test('a Lead without scalp strands still carries its detailed facial rig',()=>{
  const face={primitives:[{material:0,extras:{this:{expressions:{cheek:14}}}}]};
  const data=fixture({materials:[{name:'face'}],meshes:[face]});
  equal(leadDocument(data).materials[0].name,'face');
  throws(()=>leadDocument(fixture({materials:[{name:'face'}],meshes:[{primitives:[{material:0}]}]})),/self-contained/);
});
