import {test} from 'node:test';
import {deepEqual, equal, match, throws} from 'node:assert/strict';
import {embedLead} from '../examples/descent/lead-page.mjs';
import {embeddedBytes,leadDocument} from '../presentation/people-lead.js';

// Exercise the offline boundary independently of the optional 18 MB export.
function fixture(patch={}){
  const json=JSON.stringify({buffers:[{byteLength:4}],images:[{bufferView:0}],
    animations:[{name:'rest'}],skins:[{joints:Array.from({length:53},(_,i)=>i)}],
    meshes:[{extras:{this:{meches:[{}]}}}],...patch});
  const size=Math.ceil(json.length/4)*4, data=Buffer.alloc(size+32);
  [0x46546c67,2,data.length,size,0x4e4f534a].forEach((value,i)=>data.writeUInt32LE(value,4*i));
  data.write(json.padEnd(size),20);
  data.writeUInt32LE(4,20+size);
  data.writeUInt32LE(0x004e4942,24+size);
  return data;
}

test('People is opt-in and embedded with the original notices',()=>{
  const page='<main></main>', data=fixture();
  equal(embedLead(page),page);
  throws(()=>embedLead(page,'model.glb'),/People GLB/);
  throws(()=>embedLead(page,Uint8Array.of(0)),/People GLB/);
  throws(()=>embedLead('',data),/container/);
  const html=embedLead(page,data);
  match(html,/ICT-FaceKit/);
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
