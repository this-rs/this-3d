// Exercise the public terrain entry independently of the Nadir shaders.
import {buildSync} from 'esbuild';
import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
import {engines} from '../../scripts/support/engines.mjs';

const code=buildSync({stdin:{resolveDir:import.meta.dirname,contents:`
  import * as THREE from 'three';
  import {terrainMesh,createDaylight} from '@this-rs/3d/three';
  const canvas=document.querySelector('canvas'),renderer=new THREE.WebGLRenderer({canvas});
  renderer.setSize(32,32,false);
  const scene=new THREE.Scene(),camera=new THREE.OrthographicCamera(-1,1,1,-1,.1,20);
  camera.position.set(0,5,0);
  camera.up.set(0,0,-1);
  camera.lookAt(0,0,0);
  const grid={vertices:new Float32Array([-1,0,-1, 1,0,-1, -1,0,1, 1,0,1]),
    triangles:new Uint32Array([0,2,3,0,3,1]),cells:1,uv:new Float32Array(8)};
  const gl=renderer.getContext();
  function sample(material) {
    const mesh=terrainMesh(grid,material);
    scene.add(mesh);
    renderer.render(scene,camera);
    const pixel=new Uint8Array(4);
    gl.readPixels(16,16,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);
    mesh.children[0].geometry.dispose();
    if(!material)mesh.children[0].material.dispose();
    scene.remove(mesh);
    return [...pixel];
  }
  const sun={x:1,y:.6,z:0};
  const open=createDaylight({height:()=>0,sun,size:16});
  const wall=createDaylight({height:(x,z)=>x>2?9:0,sun,size:16});
  window.samples={base:sample(),lit:sample(open.material),shadow:sample(wall.material),error:gl.getError()};
  open.dispose();wall.dispose();renderer.dispose();
`},write:false,bundle:true,platform:'browser',format:'iife'}).outputFiles[0].text;

const browser=await chromium.launch({executablePath:engines().blink?.browser,headless:true,
  args:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--disable-dev-shm-usage']});
try {
  const page=await browser.newPage({offline:true});
  const errors=[];
  page.on('pageerror',err=>errors.push(err.message));
  page.on('console',message=>{if(message.type()==='error')errors.push(message.text());});
  await page.setContent('<canvas></canvas>');
  await page.addScriptTag({content:code});
  const s=await page.evaluate(()=>window.samples);
  assert.deepEqual(errors,[]);
  assert.equal(s.error,0);
  for(let i=0;i<3;i++) {
    assert.ok(s.base[i]>0 && s.base[i]<255);
    assert.ok(s.lit[i]>s.shadow[i] && s.shadow[i]>0);
  }
  console.log(JSON.stringify(s));
} finally {await browser.close();}
