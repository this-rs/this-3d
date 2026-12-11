import {spawnSync} from 'node:child_process';
import {mkdtempSync,mkdirSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('../',import.meta.url));
const staging=mkdtempSync(join(tmpdir(),'this-3d-consumers-'));

function run(command,args,cwd){
  const done=spawnSync(command,args,{cwd,encoding:'utf8',timeout:120_000});
  if(done.error||done.status!==0)throw new Error(
    command+' exited '+done.status+'\n'+(done.stdout??'')+(done.stderr??''),{cause:done.error});
  return done.stdout;
}

function npmConsumer(name,packages,source,{headless=false}={}){
  const cwd=join(staging,name);
  mkdirSync(cwd);
  writeFileSync(join(cwd,'package.json'),JSON.stringify({name,private:true,type:'module'}));
  run('npm',['install','--ignore-scripts','--no-audit','--no-fund','--save-exact',
    ...(headless?['--omit=peer']:[]),...packages],cwd);
  writeFileSync(join(cwd,'main.mjs'),source);
  process.stdout.write(run(process.execPath,['main.mjs'],cwd));
}

try{
  const packed=JSON.parse(run('npm',['pack','--ignore-scripts','--json','--pack-destination',staging],root));
  const tarball=join(staging,packed[0].filename);

  npmConsumer('headless-consumer',[tarball],`
import assert from 'node:assert/strict';
import {createWorld} from '@this-rs/3d/world';
import {validateSceneV2} from '@this-rs/3d/scene-schema';
import {samplePrescribedFluid} from '@this-rs/3d/prescribed-fluid';
assert.throws(()=>import.meta.resolve('three'),{code:'ERR_MODULE_NOT_FOUND'});
const scene={version:'2',nodes:[{id:'ball',position:[0,2,0],primitive:{kind:'sphere',radius:.25}}]};
const document={format:'this.world/1',scene,simulation:{bodies:[
  {id:'ball',mode:'dynamic',density:600,shape:{kind:'sphere',radius:.25}},
]}};
assert.equal(validateSceneV2(scene).nodes[0].id,'ball');
const world=await createWorld(document);
try{
  const start=world.pose('ball').position[1];
  const hit=world.raycast({origin:[0,3,0],direction:[0,-2,0],maxDistance:2});
  assert.equal(hit.id,'ball');
  assert.equal(hit.tick,0);
  assert.ok(Math.abs(hit.distance-.75)<1e-6);
  assert.deepEqual(hit.normal,[0,1,0]);
  for(let i=0;i<12;i++)world.step();
  assert.ok(world.pose('ball').position[1]<start-.1);
  assert.equal(world.tick,12);
}finally{world.dispose();}
const fluid=samplePrescribedFluid({surfaceY:0,density:1000},
  {sphere:{center:[0,0,0],radius:.25},centerOfMass:[0,0,0]});
assert.ok(Math.abs(fluid.submergedFraction-.5)<1e-12);
assert.ok(fluid.force[1]>300&&fluid.force[1]<325);
console.log('Installed headless consumer: 12 ticks, no Three.js, rigid ray query and analytic immersion.');
`,{headless:true});

  npmConsumer('visual-consumer',[tarball,'three@0.183.2'],`
import assert from 'node:assert/strict';
import {buildSceneV2} from '@this-rs/3d/scene-v2';
import {pickSceneObject} from '@this-rs/3d/three';
const view=buildSceneV2({version:'2',camera:{kind:'orthographic',position:[0,0,5]},
  nodes:[{id:'interface-knob',primitive:{kind:'box'}}]});
try{
  const hit=pickSceneObject(view.camera,view.objects,{clientX:130,clientY:75,
    rect:{left:30,top:25,width:200,height:100}});
  assert.equal(hit.id,'interface-knob');
}finally{view.dispose();}
console.log('Installed visual consumer: SceneV2 and picking through optional Three.js.');
`);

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
