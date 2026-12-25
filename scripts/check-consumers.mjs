import {spawnSync} from 'node:child_process';
import {copyFileSync,mkdtempSync,mkdirSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {tree,verifyInstalled} from './check-capabilities.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const staging=mkdtempSync(join(tmpdir(),'this-3d-consumers-'));

function run(command,args,cwd){
  const done=spawnSync(command,args,{cwd,encoding:'utf8',timeout:120_000});
  if(done.error||done.status!==0)throw new Error(
    command+' exited '+done.status+'\n'+(done.stdout??'')+(done.stderr??''),{cause:done.error});
  return done.stdout;
}

function npmConsumer(name,packages,{headless=false}={}){
  const cwd=join(staging,name);
  mkdirSync(cwd);
  writeFileSync(join(cwd,'package.json'),JSON.stringify({name,private:true,type:'module'}));
  run('npm',['install','--ignore-scripts','--no-audit','--no-fund','--save-exact',
    ...(headless?['--omit=peer']:[]),...packages,'typescript@5.9.3','@types/node@24.10.1'],cwd);
  const source='main.mts';
  copyFileSync(join(root,'scripts','fixtures','consumers',name+'.mts'),join(cwd,source));
  run(process.execPath,['node_modules/typescript/bin/tsc','--strict','--noUncheckedIndexedAccess',
    '--skipLibCheck','false','--noEmit','--module','NodeNext','--target','ES2022',
    '--lib','ES2022,DOM','--types','node',source],cwd);
  process.stdout.write(run(process.execPath,[source],cwd));
}

try{
  const packed=JSON.parse(run('npm',['pack','--ignore-scripts','--json','--pack-destination',staging],root));
  const tarball=join(staging,packed[0].filename);

  npmConsumer('headless-consumer',[tarball],{headless:true});
  npmConsumer('published-level-consumer',[tarball],{headless:true});
  npmConsumer('tools-consumer',[tarball],{headless:true});
  npmConsumer('country-consumer',[tarball],{headless:true});
  npmConsumer('lattice-consumer',[tarball],{headless:true});
  npmConsumer('ground-consumer',[tarball],{headless:true});
  npmConsumer('liquids-consumer',[tarball],{headless:true});
  npmConsumer('virtual-geometry-consumer',[tarball],{headless:true});
  npmConsumer('visual-consumer',[tarball,'three@0.183.2','@types/three@0.183.1']);
  npmConsumer('figure-consumer',[tarball,'three@0.183.2','@types/three@0.183.1']);
  npmConsumer('capabilities-consumer',[tarball,'three@0.183.2','@types/three@0.183.1']);
  // Every entry opens from where it was installed, with the names that it declares; without Three, all but those that draw.
  for(const name of ['headless-consumer','capabilities-consumer']){
    const {entries,opened,names}=await verifyInstalled(join(staging,name),tree().exports);
    console.log('Installed in '+name+': '+opened+' of '+entries+' entries open, '+names+' names.');
    if(name==='capabilities-consumer'&&opened!==entries)throw new Error('With Three, an entry does not open');
  }

  const rust=join(staging,'rust');
  mkdirSync(join(rust,'src'),{recursive:true});
  writeFileSync(join(rust,'Cargo.toml'),
    '[package]\nname = "motion-consumer"\nversion = "0.1.0"\nedition = "2024"\n\n'+
    '[dependencies]\nthis-3d = { path = '+JSON.stringify(resolve(root))+' }\n');
  writeFileSync(join(rust,'src','main.rs'),`
use this_3d::{fixed_frame, interpolate_poses, MOTION_STEP};
fn main() {
    let frame = fixed_frame(MOTION_STEP / 2.0, 5.0);
    assert_eq!(frame.steps, 5);
    assert!((frame.alpha() - 0.5).abs() < 1.0e-12);
    let mut out = [0.0, 0.0, 0.0, 0.0, 42.0];
    assert_eq!(interpolate_poses(&[0.0, 0.0, 0.0, 0.0], &[2.0, 4.0, 6.0, 0.0],
      frame.alpha(), &mut out), 1);
    assert!((out[2] - 3.0).abs() < 1.0e-12);
    assert_eq!(out[4], 42.0);
    println!("Standalone Cargo consumer: native clock and pose interpolation.");
}
`);
  process.stdout.write(run('cargo',['run','--quiet','--offline'],rust));
}finally{rmSync(staging,{recursive:true,force:true});}
