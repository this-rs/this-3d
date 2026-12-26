// Build the same solver for the offline loader and the unbundled example.
// Keep the compiler output outside version control under web/build/.
import {promisify} from 'node:util';
import {execFile} from 'node:child_process';
import {mkdirSync,writeFileSync} from 'node:fs';

const dest=new URL('../../build/',import.meta.url);
mkdirSync(dest,{recursive:true});
const {stdout:bytes}=await promisify(execFile)('rustc',[
  '--target','wasm32-unknown-unknown','--edition=2024','--crate-type=cdylib',
  '-Copt-level=s','-Cpanic=abort','-Cstrip=symbols','solver.rs','-o','-'
],{cwd:import.meta.dirname,encoding:'buffer'});
if(!WebAssembly.validate(bytes))throw Error('Invalid watch module');
writeFileSync(new URL('meridian.js',dest),
  `export default Uint8Array.from(atob('${bytes.toString('base64')}'),c=>c.charCodeAt(0));\n`);
