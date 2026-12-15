import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import init,{editMesh} from '../web/examples/mesh-authoring/wasm/mesh_edit.js';

await init({module_or_path:await readFile(new URL('../web/examples/mesh-authoring/wasm/mesh_edit_bg.wasm',import.meta.url))});
const exe=resolve(process.env.CARGO_TARGET_DIR??'target','debug',
  process.platform==='win32'?'mesh-edit.exe':'mesh-edit');
const runNative=input=>spawnSync(exe,[],{input,encoding:'utf8'});
const encode=(mesh,at_m)=>new TextEncoder().encode(JSON.stringify({
  version:1,mesh,operation:{kind:'section',axis:'z',at_m},
}));
const ring=(x=0)=>{
  const positions=[];
  for(const corners of [[[0,0],[8,0],[8,6],[0,6]],[[2,2],[5,2],[5,4],[2,4]]]){
    for(const z of [0,2]) for(const [a,b] of corners)positions.push([a+x,b,z]);
  }
  const faces=[];
  for(let i=0;i<4;i++){
    const j=(i+1)%4;
    for(const vertices of [[i,j,j+4,i+4],[i+8,i+12,j+12,j+8],[i+4,j+4,j+12,i+12],[i,i+8,j+8,j]])faces.push({vertices});
  }
  return {positions,faces};
};
const accept=(mesh,at)=>{
  const input=encode(mesh,at);
  const native=runNative(input);
  assert.equal(native.status,0,native.stderr||String(native.error));
  const result=JSON.parse(native.stdout);
  assert.deepEqual(result,JSON.parse(new TextDecoder().decode(editMesh(input))));
  return result;
};
const ringResult=accept(ring(),0.45);
assert.deepEqual(ringResult.signed_areas_m2,[48,-6]);
assert.equal(ringResult.algebraic_area_m2,42);
assert.equal(ringResult.perimeter_m,38);
assert.equal(ringResult.loops_m.length,2);
assert.equal(accept(ring(980),0.45).algebraic_area_m2,42);
const triangulated=ring();
triangulated.faces=triangulated.faces.flatMap(({vertices:[a,b,c,d]})=>[
  {vertices:[a,b,c]},{vertices:[a,c,d]},
]);
assert.equal(accept(triangulated,0.45).algebraic_area_m2,42);
for(const face of triangulated.faces)face.vertices.reverse();
assert.deepEqual(accept(triangulated,0.45).signed_areas_m2,[-48,6]);
assert.deepEqual(accept(ring(),-1).loops_m,[]);
const reject=(mesh,at,reason)=>{
  const input=encode(mesh,at);
  const native=runNative(input);
  assert.equal(native.status,1,native.stderr||String(native.error));
  assert.equal(native.stdout,'');
  assert.match(native.stderr,reason);
  assert.throws(()=>editMesh(input),reason);
};
reject(ring(),0,/section plane meets a vertex or coplanar edge\/face/);
const duplicate=ring();
duplicate.positions.push(...duplicate.positions);
duplicate.faces.push(...duplicate.faces.map(({vertices})=>({vertices:vertices.map(i=>i+16)})));
reject(duplicate,0.45,/section contours cross or touch/);
console.log(JSON.stringify({accepted:5,refused:2,ringAreaM2:42,ringPerimeterM:38}));
