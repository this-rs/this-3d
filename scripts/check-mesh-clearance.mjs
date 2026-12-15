import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import init,{editMesh} from '../web/examples/mesh-authoring/wasm/mesh_edit.js';

await init({module_or_path:await readFile(new URL('../web/examples/mesh-authoring/wasm/mesh_edit_bg.wasm',import.meta.url))});
const exe=resolve(process.env.CARGO_TARGET_DIR??'target','debug',
  process.platform==='win32'?'mesh-edit.exe':'mesh-edit');
const native=input=>spawnSync(exe,[],{input,encoding:'utf8'});
const tri=(x,y,z)=>({positions:[[x,y,z],[x+1,y,z],[x,y+1,z]],faces:[{vertices:[0,1,2]}]});
const tetra=(scale, offset)=>({positions:[[0,0,0],[1,0,0],[0,1,0],[0,0,1]].map(
  a=>a.map(v=>v*scale+offset)),faces:[[0,2,1],[0,1,3],[0,3,2],[1,2,3]].map(vertices=>({vertices}))});
const req=(mesh,other,max_face_pairs)=>new TextEncoder().encode(JSON.stringify({
  version:1,mesh,operation:{kind:'surface_clearance',other,max_face_pairs},
}));
function accept(a,b,expected) {
  const input=req(a,b);
  const x=native(input);
  assert.equal(x.status,0,x.stderr||String(x.error));
  const result=JSON.parse(x.stdout), viaWasm=JSON.parse(new TextDecoder().decode(editMesh(input)));
  assert.deepEqual(result,viaWasm);
  assert.equal(result.semantics,'unsigned_static_triangle_surface');
  assert.ok(Math.abs(result.distance_m-expected)<1e-12);
  return result;
}
const a=tri(0,0,0),b=tri(0,0,.25);
assert.equal(accept(a,b,.25).point_b_m[2],.25);
assert.equal(accept(b,a,.25).point_a_m[2],.25);
accept(a,a,0);
// Inner tetrahedron occupies the outer tetrahedron's interior,
// but their surfaces are distinct: the closest distance is to a coordinate plane.
accept(tetra(4,0),tetra(.25,.125),.125);
const doubled={...b,faces:[...b.faces,...b.faces]};
for(const [input,watch] of [[req(a,doubled,1),/budget/],[req(a,b,0),/1\.\.=65536/],
  [req(a,{...b,faces:[{vertices:[0,1,9]}]},1),/side: B/]]) {
  const x=native(input);
  assert.equal(x.status,1,x.stderr||String(x.error));
  assert.equal(x.stdout,'');
  assert.match(x.stderr,watch);
  assert.throws(()=>editMesh(input),watch);
}
console.log(JSON.stringify({accepted:4,refused:3,planeGapM:.25,nestedSurfaceGapM:.125}));
