// Exercise the public terrain entry independently of the Nadir shaders.
import {buildSync} from 'esbuild';
import {chromium} from 'playwright-core';
import assert from 'node:assert/strict';
import {engines} from '../../scripts/support/engines.mjs';

const code=buildSync({stdin:{resolveDir:import.meta.dirname,contents:`
  import * as THREE from 'three';
  import {terrainMesh,createDaylight} from '@this-rs/3d/three';
  import {daylightGLSL} from '../../src/daylight.js';
  import {lunarGLSL} from '../../src/lunar-shader.js';
  import {landscapeAirGLSL,landscapeLightGLSL} from './landscape-light.js';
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
  open.dispose();wall.dispose();

  // Probe the landscape functions in isolation in the same context.
  const probe=new THREE.ShaderMaterial({
    vertexShader:'void main(){gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader:landscapeAirGLSL+landscapeLightGLSL+\`
      void main(){
        vec3 air=vec3(landscapePath(4000.,0.,0.),landscapePath(4000.,500.,1500.),
                      landscapePath(4000.,-500.,1500.))/8000.;
        vec3 vis=vec3(1.,.72,.12);
        vec3 shade=groundVisibility(reliefLight(vis,.36,.36,0.),0.,.75);
        vec3 snow=reliefLight(vec3(0.,vis.gb),.36,.36,1.);
        gl_FragColor=vec4(gl_FragCoord.x<10.?air:gl_FragCoord.x<20.?shade:snow,1.);
      }
    \`
  });
  sample(probe);
  const row=new Uint8Array(32*4);
  gl.readPixels(0,16,32,1,gl.RGBA,gl.UNSIGNED_BYTE,row);
  window.landscape={row:[...row],error:gl.getError()};
  probe.dispose();

  // Isolate reflected light at normal incidence. With black diffuse,
  // roughness .5 and N=L=V, the result must be 4*F0*dayBeam. The last
  // pixel puts only the view behind the perturbed normal.
  const dielectric=new THREE.ShaderMaterial({
    uniforms:{sun:{value:new THREE.Vector3(0,1,0)}},
    vertexShader:probe.vertexShader,
    fragmentShader:daylightGLSL+\`
      void main(){
        float x=gl_FragCoord.x;
        vec3 view=x>24.?normalize(vec3(.8,-.6,0.)):sun;
        vec3 black=vec3(0.),open=vec3(1.);
        vec3 value=x<8.?dayCoated(black,sun,view,.5,open,1.):
          dayDielectric(black,sun,view,.5,open,x<16.?1.:.5,.0204);
        gl_FragColor=vec4(value,1.);
      }
    \`
  });
  sample(dielectric);
  gl.readPixels(0,16,32,1,gl.RGBA,gl.UNSIGNED_BYTE,row);
  window.dielectric={row:[...row],error:gl.getError()};
  dielectric.dispose();

  // Resolve the lunar disc across 24 pixels. A quarter reverses sides
  // with the Sun. A perfectly aligned equal-sized Sun leaves no seam.
  const discs=new THREE.ShaderMaterial({
    uniforms:{solar:{value:new THREE.Vector3()},shade:{value:0},centre:{value:new THREE.Vector3()}},
    vertexShader:probe.vertexShader,
    fragmentShader:lunarGLSL+\`
      uniform vec3 solar,centre;
      uniform float shade;
      void main(){
        vec3 ray=normalize(vec3((gl_FragCoord.xy-16.)*.0004,1.));
        vec3 moon=vec3(0.,0.,1.);
        vec3 c=centre.z==0.?lunarDiscs(ray,solar,moon,.0048,.0048,shade,vec3(1.),.7):
          lunarDiscs(ray,solar,moon,.0048,.0048,shade,vec3(1.),.7,centre);
        gl_FragColor=vec4(c,1.);
      }
    \`
  });
  function lunarRow([x,z,shade,offset]){
    discs.uniforms.solar.value.set(x,0,z).normalize();
    discs.uniforms.centre.value.set(offset??0,0,offset===undefined?0:380000);
    discs.uniforms.shade.value=shade;
    sample(discs);
    gl.readPixels(0,16,32,1,gl.RGBA,gl.UNSIGNED_BYTE,row);
    return [...row].filter((v,i)=>i%4!==3);
  }
  window.lunar=[[0,1,0],[1,0,0],[-1,0,0],[0,-1,0],[0,-1,1],[.0048,1,0]].map(lunarRow);
  // Keep the apparent Moon centred. Move the planet's shadow across
  // it in km. At this distance the projected umbra radius is 4560 km.
  window.shadowRows=[[0,-1,0,11000],[0,-1,0,6500],[0,-1,.46,4560],
                     [0,-1,1,0],[0,-1,.46,-4560]].map(lunarRow);
  discs.dispose();renderer.dispose();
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
  const {row,error}=await page.evaluate(()=>window.landscape);
  assert.equal(error,0);
  const rgb=x=>row.slice(4*x,4*x+3);
  // Independent midpoint quadrature, folding the reflected leg at y=0.
  const air=rgb(5);
  for(const [i,[start,end]] of [[0,0],[500,1500],[-500,1500]].entries()){
    let mean=0;
    for(let j=0;j<256;j++){
      const h=Math.abs(start+(end-start)*(j+.5)/256);
      mean+=((1+h/3400)**-2+.86*(1+h/1100)**-2)/256;
    }
    assert.ok(Math.abs(air[i]-.5*255*mean)<1);
  }
  const shade=rgb(15),snow=rgb(25);
  assert.equal(shade[0]+snow[0],0);
  assert.ok(Math.abs(shade[1]-.72*.75*255)<1 && Math.abs(shade[2]-.12*.75*255)<1);
  assert.ok(snow[1]>shade[1] && snow[1]<.72*255);
  assert.ok(snow[2]>.12*255 && snow[2]<.48*255);
  const coat=await page.evaluate(()=>window.dielectric);
  assert.equal(coat.error,0);
  assert.deepEqual(errors,[]);
  for(const [x,f0] of [[4,.035],[12,.0204],[20,.0102],[28,0]]){
    for(const [i,beam] of [2.20,1.81,1.42].entries()){
      const value=coat.row[4*x+i];
      assert.ok(Math.abs(value-255*4*f0*beam)<1,`dielectric ${x} channel ${i} = ${value}`);
    }
  }
  const [total,east,west,full,red,partial]=await page.evaluate(()=>window.lunar);
  assert.ok(total.every(value=>value===0));
  assert.ok(east[3*9]===0&&east[3*22]>100);
  assert.ok(west[3*9]>100&&west[3*22]===0);
  assert.ok(full[3*9]>150&&full[3*22]>150&&full[3]===0);
  assert.ok(red[3*9]>red[3*9+1]&&red[3*9]<full[3*9]/5);
  assert.ok(partial[3*22]===0&&partial[3*30]>245);
  const [outside,penumbra,enter,dark,leave]=await page.evaluate(()=>window.shadowRows);
  assert.deepEqual(outside,full);
  assert.deepEqual(dark,red);
  const left=3*9+1,right=3*22+1;
  assert.ok(penumbra[left]<full[left]*.4&&penumbra[right]>full[right]*.65);
  assert.ok(enter[left]===dark[left]&&enter[right]>dark[right]+20);
  assert.ok(leave[right]===dark[right]&&leave[left]>dark[left]+20);
  console.log(JSON.stringify(s));
} finally {await browser.close();}
