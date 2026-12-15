import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import init,{editMesh} from '../web/examples/mesh-authoring/wasm/mesh_edit.js';

const path=new URL('../web/examples/mesh-authoring/wasm/mesh_edit_bg.wasm',import.meta.url);
await init({module_or_path:await readFile(path)});
const exe=resolve(process.env.CARGO_TARGET_DIR??'target','debug',
  process.platform==='win32'?'mesh-edit.exe':'mesh-edit');
const inputFor=op=>new TextEncoder().encode(JSON.stringify({
  version:1,operation:{kind:'apply_stack',ops:[op],dry_run:true},
}));
const runNative=input=>spawnSync(exe,[],{input,encoding:'utf8'});

const two32=2**32;
for(const [op,accepted,overflow,vertices] of [
  ['box',1,two32+1,8],
  ['box',[1,1,1],[1,two32+1,1],8],
  ['cylinder',8,two32+8,16],
]){
  const rejected=inputFor({op,segments:overflow});
  const nativeRefusal=runNative(rejected);
  assert.equal(nativeRefusal.status,1,nativeRefusal.stderr||String(nativeRefusal.error));
  assert.match(nativeRefusal.stderr,/segments/);
  assert.equal(nativeRefusal.stdout,'');
  assert.throws(()=>editMesh(rejected),/segments/,JSON.stringify({op,overflow}));

  const valid=inputFor({op,segments:accepted});
  const native=runNative(valid);
  assert.equal(native.status,0,native.stderr||String(native.error));
  for (const result of [JSON.parse(native.stdout), JSON.parse(new TextDecoder().decode(editMesh(valid)))]) {
    assert.equal(result.dry_run,true);
    assert.equal(result.stats.vertices,vertices);
  }
}
console.log(JSON.stringify({oversizedCases:3,validControls:3}));
