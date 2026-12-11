import test from 'node:test';
import {equal} from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {syncLocalInstall} from '../scripts/local-install.mjs';

test('desktop dependency preparation replaces changed same-version local package bytes',t=>{
  const root=mkdtempSync(join(tmpdir(),'this3d-lab-install-'));
  const lab=join(root,'lab'),web=join(root,'web'),vite=join(lab,'fake-vite');
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const offline=process.env.npm_config_offline;
  process.env.npm_config_offline='true';
  t.after(()=>{
    if(offline===undefined)delete process.env.npm_config_offline;
    else process.env.npm_config_offline=offline;
  });
  const put=(directory,name,value)=>writeFileSync(join(directory,name),JSON.stringify(value)+'\n');
  mkdirSync(join(web,'src'),{recursive:true});
  mkdirSync(vite,{recursive:true});
  put(web,'package.json',{name:'@this-rs/3d',version:'0.1.0',type:'module',
    exports:{'./motion':'./src/motion.js'},files:['src']});
  put(vite,'package.json',{name:'vite',version:'1.0.0',bin:{vite:'cli.js'}});
  writeFileSync(join(vite,'cli.js'),'#!/usr/bin/env node\n');
  put(lab,'package.json',{name:'lab-install-test',version:'1.0.0',private:true,
    dependencies:{'@this-rs/3d':'file:../web'},devDependencies:{vite:'file:./fake-vite'}});
  writeFileSync(join(lab,'.npmrc'),'install-links=true\n');
  const source=join(web,'src','motion.js');
  const installed=join(lab,'node_modules','@this-rs','3d','src','motion.js');
  const version=join(lab,'node_modules','@this-rs','3d','package.json');
  writeFileSync(source,'export const build="first";\n');
  execFileSync('npm',['install','--package-lock-only','--offline','--ignore-scripts','--no-audit','--no-fund'],{cwd:lab});
  equal(syncLocalInstall(lab),true);
  equal(readFileSync(installed,'utf8'),readFileSync(source,'utf8'));
  equal(JSON.parse(readFileSync(version,'utf8')).version,'0.1.0');
  writeFileSync(source,'export const build="second";\n');
  equal(syncLocalInstall(lab),true);
  equal(readFileSync(installed,'utf8'),readFileSync(source,'utf8'));
  equal(JSON.parse(readFileSync(version,'utf8')).version,'0.1.0');
  equal(syncLocalInstall(lab),false);
});
