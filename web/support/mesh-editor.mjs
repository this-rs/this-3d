// The mesh editor for the scripts and the tests of this repository, in Node: the binary that `MESH_EDIT` names, or its
// WebAssembly where `scripts/build-mesh-authoring.sh` built it.
import {spawn} from 'node:child_process';
import {existsSync, readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

/** What an editor answers with, read: bytes of JSON, whichever editor it is. */
export const readAnswer = answer => JSON.parse(new TextDecoder().decode(answer));
/** Runs the native editor at `path`: one process for each request. */
export const nativeEditor = path => request => new Promise((done, fail) => {
  const child = spawn(path, [], {stdio: ['pipe', 'pipe', 'pipe']}), answer = [], wrong = [];
  child.stdout.on('data', chunk => answer.push(chunk)); child.stderr.on('data', chunk => wrong.push(chunk));
  child.once('error', fail).once('close', code => code === 0 ? done(new Uint8Array(Buffer.concat(answer))) : fail(new Error(String(Buffer.concat(wrong)).trim() || path + ' ended with ' + code)));
  child.stdin.on('error', () => {}).end(request);
});
const built = new URL('../examples/mesh-authoring/wasm/mesh_edit_bg.wasm', import.meta.url);
export const wasmEditorBuilt = () => existsSync(fileURLToPath(built));
export async function wasmEditor() {
  const {default: init, editMesh} = await import('../examples/mesh-authoring/wasm/mesh_edit.js');
  await init({module_or_path: readFileSync(built)});
  return request => editMesh(typeof request === 'string' ? new TextEncoder().encode(request) : request);
}
/** Whichever there is: `{kind, edit}`. */
export async function openEditor(native = process.env.MESH_EDIT) {
  if (native) return {kind: 'native', edit: nativeEditor(native)};
  if (wasmEditorBuilt()) return {kind: 'WebAssembly', edit: await wasmEditor()};
  throw new Error('No mesh editor: name the binary with MESH_EDIT, or build its WebAssembly with scripts/build-mesh-authoring.sh');
}
