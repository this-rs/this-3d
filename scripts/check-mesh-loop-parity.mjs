import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import init,{editMesh} from '../web/examples/mesh-authoring/wasm/mesh_edit.js';

const path=new URL('../web/examples/mesh-authoring/wasm/mesh_edit_bg.wasm',import.meta.url);
await init({module_or_path:await readFile(path)});
const exe=resolve(process.env.CARGO_TARGET_DIR??'target','debug',
  process.platform==='win32'?'mesh-edit.exe':'mesh-edit');
const face=(vertices,i)=>({vertices,uv:[[i,0],[1+i,0],[i,1]],material:i%2});
const mesh={positions:[[0,0,0],[1,0,0],[0,1,0],[0,0,1]],
  faces:[[0,2,1],[0,1,3],[0,3,2],[1,2,3]].map(face)};
let greatestDelta=0, vertices=0;
function compare(operation){
  const input=new TextEncoder().encode(JSON.stringify({version:1,mesh,operation}));
  const native=spawnSync(exe,[],{input,encoding:'utf8'});
  assert.equal(native.status,0,native.stderr||String(native.error));
  const reference=JSON.parse(native.stdout), wasm=JSON.parse(new TextDecoder().decode(editMesh(input)));
  assert.deepEqual(wasm.creases,reference.creases);
  assert.deepEqual(wasm.mesh.faces,reference.mesh.faces);
  assert.equal(wasm.mesh.positions.length,reference.mesh.positions.length);
  wasm.mesh.positions.forEach((value,k)=>{
    vertices++;
    value.forEach((x,i)=>{
      const delta=Math.abs(x-reference.mesh.positions[k][i]);
      assert.ok(delta<=2e-14);
      greatestDelta=Math.max(greatestDelta,delta);
    });
  });
  return wasm;
}
const smooth=compare({kind:'subdivide_loop',levels:1});
assert.ok(Math.abs(smooth.mesh.positions[0][0]-3/16)<2e-14);
const crease=compare({kind:'subdivide_loop',levels:2,creases:[[0,1],[0,2],[0,3]]});
assert.deepEqual(crease.mesh.positions[0],[0,0,0]);
assert.equal(crease.creases.length,12);
function refuses(creases){
  const request=new TextEncoder().encode(JSON.stringify({version:1,mesh,operation:{kind:'subdivide_loop',levels:1,creases}}));
  const native=spawnSync(exe,[],{input:request,encoding:'utf8'});
  assert.equal(native.status,1);
  assert.match(native.stderr,/InvalidCrease/);
  assert.throws(()=>editMesh(request),/InvalidCrease/);
}
refuses([[0,99]]);
refuses([[0,1],[1,0]]);
console.log(JSON.stringify({vertices,greatestDelta,invalidCases:2}));

// Tool-discovery roundtrip through the native binary and the real WASM export.
const request=(operation)=>new TextEncoder().encode(JSON.stringify({version:1,operation}));
function catalogue(query){
  const input=request({kind:'operations',...query});
  const native=spawnSync(exe,[],{input,encoding:'utf8'});
  assert.equal(native.status,0,native.stderr||String(native.error));
  const wasm=new TextDecoder().decode(editMesh(input));
  assert.equal(wasm,native.stdout);
  return wasm;
}
const whole=catalogue({});
const summary=catalogue({summary:true});
const form=catalogue({family:'forme'});
const box=catalogue({name:'box'});
assert.ok(summary.length*4<whole.length);
assert.ok(form.length<whole.length);
assert.deepEqual(JSON.parse(box).operations.map(row=>row.fields),
  [['size','segments','at','rotate']]);
const invalid=request({kind:'operations',name:'typo'});
assert.match(spawnSync(exe,[],{input:invalid,encoding:'utf8'}).stderr,/unknown stack operation/);
assert.throws(()=>editMesh(invalid),/unknown stack operation/);
console.log(JSON.stringify({catalogueQueries:4,fullBytes:Buffer.byteLength(whole),
  summaryBytes:Buffer.byteLength(summary),boxBytes:Buffer.byteLength(box)}));

// A figure that is made even, cut, stroked sixty-eight times and cooked: the native editor and the WebAssembly one give the
// same bytes.
const {cookFigure}=await import('../web/examples/detailed-figure/cook.mjs'), {nativeEditor,wasmEditor}=await import('../web/support/mesh-editor.mjs');
const [one,other]=await Promise.all([nativeEditor(exe),await wasmEditor()].map(edit=>cookFigure(edit,['far'])));
assert.deepEqual(one.far.parts.map(({sha256})=>sha256),other.far.parts.map(({sha256})=>sha256));
console.log(JSON.stringify({figure:one.far.triangles,sha256:one.far.parts[0].sha256}));
