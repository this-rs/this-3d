// Read the actual instanced crown in the display and linear reflection passes.
import {buildSync} from 'esbuild';
import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
import {engines} from '../../scripts/support/engines.mjs';

const code=buildSync({stdin:{resolveDir:import.meta.dirname,contents:`
  import * as THREE from 'three';
  import {createTreeline} from './treeline.js';
  import {pictures} from './impostor.js';
  const renderer=new THREE.WebGLRenderer({canvas:document.querySelector('canvas'),alpha:true});
  renderer.setSize(2,1,false);
  const scene=new THREE.Scene(),camera=new THREE.OrthographicCamera(-1,1,.5,-.5,.1,5000);
  const gl=renderer.getContext();
  // One 10 m tree. The two halves of its picture are both fully opaque
  // but send back a different share of the light. Repeat them for every
  // form and side: this one shows its back, a picture in a mirror.
  const baked={all:new Float32Array([0,16,0,10,1,.5,.5,0]),shade:new Uint8Array(1024*1024),
    boxes:[-10,-30,-10,10,30,10],starts:[0,1],crowns:[0]};
  const layers=18*pictures,texels=new Uint8Array(8*layers);
  for(let i=0;i<layers;i++)texels.set(i%2?[192,192,192,0,96,96,96,0]:[192,192,192,255,96,96,96,255],8*i);
  const atlas=new THREE.DataArrayTexture(texels,2,1,layers);
  atlas.needsUpdate=true;
  const boxes=Array.from({length:18},()=>new THREE.Vector4(10,10,0,.4));
  const sun=new THREE.Vector3(0,.08,-1).normalize();
  const map=new THREE.DataTexture(new Uint8Array(4*32),1,32),axis=new THREE.Vector2();
  const stand=createTreeline(null,{texture:atlas,boxes},sun,{map,axis},null,baked);
  scene.add(stand.mesh);
  function sample(distance,mirror,firstLitRow=32){
    // Put the root in row 16 and the eye in row 28. Lighting only
    // rows 17+ opens the path to the sun while keeping the tree black.
    axis.set(.375/distance,0);
    map.image.data.fill(0).fill(255,4*firstLitRow);
    map.needsUpdate=true;
    camera.position.set(0,mirror?-20.2:20.2,distance);
    camera.lookAt(0,20.2,0);
    stand.update(0,camera);
    renderer.render(scene,camera);
    const row=new Uint8Array(8);
    gl.readPixels(0,0,2,1,gl.RGBA,gl.UNSIGNED_BYTE,row);
    return [[...row.slice(0,4)],[...row.slice(4)]];
  }
  window.samples=[false,true].map(mirror=>({
    mirror,near:sample(120,mirror),shade:sample(4000,mirror),lit:sample(4000,mirror,0),
    blocked:sample(600,mirror),shaft:sample(600,mirror,17)
  }));
  // A short, sunlit path proves the atlas still modulates the tree itself.
  sun.set(0,1,0);
  window.control=sample(120,false,0);
  window.glError=gl.getError();
  stand.dispose();atlas.dispose();map.dispose();renderer.dispose();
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
  const {samples,control,glError}=await page.evaluate(()=>({
    samples:window.samples,control:window.control,glError:window.glError
  }));
  assert.deepEqual(errors,[]);
  assert.equal(glError,0);
  assert.ok(control[1][1]>control[0][1]+4,'sunlit foliage lost its density contrast');
  for(const {mirror,near,shade,lit,blocked,shaft} of samples){
    const pass=mirror?'linear mirror':'display';
    for(const pair of [near,shade,lit,blocked,shaft]){
      for(const pixel of pair)assert.equal(pixel[3],255,pass+' crown opacity');
    }
    // At zero surface radiance only the air remains. Allow one code
    // value of interpolation/rounding noise between the two texels.
    for(const pair of [shade,blocked,shaft]){
      for(let i=0;i<3;i++)assert.ok(Math.abs(pair[0][i]-pair[1][i])<=1,
        `${pass} air varies with cover: ${pair}`);
    }
    for(let i=0;i<2;i++){
      const [r,g,b]=shade[i];
      // The same warm haze is around .39 in linear red or .65 in sRGB.
      assert.ok(Math.abs(r-(mirror?100:165))<20&&r>g&&g>b&&r>near[i][0]+60,
        `${pass} sunset haze: ${shade[i]}`);
      // Compare in linear light. Both eyes see about 0.065 of added
      // red radiance from the exposed column, with the crown in shade.
      const linear=v=>mirror?v/255:((v/255+.055)/1.055)**2.4;
      const gain=linear(shaft[i][0])-linear(blocked[i][0]);
      assert.ok(gain>.05&&gain<.08,`${pass} 600 m shaft gain: ${gain}`);
      assert.ok(lit[i][0]>r&&lit[i][0]<255,`${pass} distant sunlit crown: ${lit[i]}`);
    }
  }
  console.log(JSON.stringify({samples,control}));
} finally {await browser.close();}
