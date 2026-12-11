import test from 'node:test';
import {equal,notEqual,throws} from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {cpSync,mkdtempSync,mkdirSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('../',import.meta.url));
test('producer generation is reproducible and detects nested runtime or Rapier lock changes',t=>{
  const copy=mkdtempSync(join(tmpdir(),'this3d-producer-'));
  t.after(()=>rmSync(copy,{recursive:true,force:true}));
  mkdirSync(join(copy,'web'));
  mkdirSync(join(copy,'scripts'));
  for(const path of ['scripts/checkpoint-producer.mjs','package.json','web/package.json','web/package-lock.json','web/src'])
    cpSync(join(root,path),join(copy,path),{recursive:true});
  const run=(...arguments_)=>execFileSync(process.execPath,[join(copy,'scripts/checkpoint-producer.mjs'),...arguments_],
    {stdio:['ignore','pipe','pipe']});
  const encoded=join(copy,'web/src/checkpoint-producer-generated.js');
  const current=()=>readFileSync(encoded,'utf8');
  const initial=current();
  run('--check');
  run();
  equal(current(),initial);

  const fluid=join(copy,'web/src/spatial-water-exchange.js');
  writeFileSync(fluid,readFileSync(fluid,'utf8').replaceAll('\n','\r\n'));
  run('--check');
  const originalFluid=readFileSync(fluid,'utf8');
  writeFileSync(fluid,originalFluid+'// change to a covered owner');
  throws(()=>run('--check'),/Stale checkpoint producer/);
  writeFileSync(fluid,originalFluid);
  run('--check');
  const nested=join(copy,'web/src/subfolder');
  mkdirSync(nested);
  writeFileSync(join(nested,'new-runtime.mjs'),'export const example=1;\n');
  throws(()=>run('--check'),/Stale checkpoint producer/);
  run();
  notEqual(current(),initial);
  rmSync(nested,{recursive:true});
  run();
  equal(current(),initial);

  const lock=join(copy,'web/package-lock.json');
  const parsed=JSON.parse(readFileSync(lock,'utf8'));
  const dependency=parsed.packages['node_modules/@dimforge/rapier3d-compat'];
  dependency.integrity='sha512-'+Buffer.alloc(64,101).toString('base64');
  writeFileSync(lock,JSON.stringify(parsed));
  throws(()=>run('--check'),/Stale checkpoint producer/);
  run();
  notEqual(current(),initial);
  dependency.version='0.0.0';
  writeFileSync(lock,JSON.stringify(parsed));
  throws(()=>run(),/matching exact Rapier pin/);
});
