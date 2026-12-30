// Probe the public night-sky shader independently of clouds and tone mapping.
// Every target comes from the same observation controls as Nadir's telescope.
import assert from 'node:assert/strict';
import {buildSync} from 'esbuild';
import {chromium} from 'playwright-core';
import {engines} from '../../scripts/support/engines.mjs';
import {lunarSky,observerFrame} from '@this-rs/3d/lunar-sky';
import {nightFrame} from '../../src/stellar-atlas.js';
import {sightline} from './observations.js';
import {drawDiscs} from './software-light.js';

const code=buildSync({stdin:{resolveDir:import.meta.dirname,contents:`
  import * as THREE from 'three';
  import {createNightSky,nightGLSL} from '@this-rs/3d/night-sky';
  const renderer=new THREE.WebGLRenderer({canvas:document.querySelector('canvas')});
  renderer.setSize(17,17,false);
  const scene=new THREE.Scene(),camera=new THREE.Camera(),night=createNightSky();
  const uniforms={...night.uniforms,axis:{value:new THREE.Vector3()},solar:{value:new THREE.Vector3()},
    lunar:{value:new THREE.Vector3()},eclipse:{value:0},space:{value:0},reflected:{value:0},focal:{value:0}};
  const material=new THREE.ShaderMaterial({
    uniforms,
    vertexShader:'void main(){gl_Position=vec4(position.xy,0.,1.);}',
    fragmentShader:nightGLSL+\`
      uniform vec3 axis,solar,lunar;
      uniform float eclipse,space,reflected,focal;
      void main(){
        vec3 right=normalize(cross(axis,vec3(0.,0.,1.)));
        vec2 uv=(gl_FragCoord.xy-8.5)/focal;
        vec3 ray=normalize(axis+uv.x*right+uv.y*cross(axis,right));
        vec3 flux=nightRadiance(ray,solar,lunar,.0047,.0048,reflected,eclipse,space);
        gl_FragColor=vec4(flux/6.,1.);
      }
    \`
  });
  const mesh=new THREE.Mesh(new THREE.PlaneGeometry(2,2),material);
  mesh.frustumCulled=false;
  scene.add(mesh);
  const gl=renderer.getContext();
  window.probe=({basis,sun,moon,star,planet,below})=>{
    night.update(1,0,basis);
    function sample(ray,options={}){
      uniforms.axis.value.fromArray(ray);
      uniforms.solar.value.fromArray(options.sun??sun);
      uniforms.lunar.value.fromArray(options.moon??moon);
      uniforms.space.value=options.space??0;
      uniforms.reflected.value=options.reflected??0;
      uniforms.eclipse.value=options.eclipse??0;
      uniforms.focal.value=options.focal??8000;
      renderer.render(scene,camera);
      const row=new Uint8Array(17*4);
      gl.readPixels(0,8,17,1,gl.RGBA,gl.UNSIGNED_BYTE,row);
      const rgb=x=>[...row.slice(4*x,4*x+3)];
      return {peak:rgb(8),next:rgb(9),edge:rgb(15)};
    }
    const noon=[0,1,0];
    const samples={
      star:sample(star),wide:sample(star,{focal:500}),planet:sample(planet),
      moonlit:sample(star,{reflected:1}),day:sample(star,{sun:noon}),
      eclipse:sample(star,{sun:noon,eclipse:1}),below:sample(below),orbit:sample(below,{space:1}),
      lunarMask:sample(star,{moon:star}),solarMask:sample(planet,{space:1,sun:planet}),
    };
    // Quarter turn about local up. The original rays must now see empty
    // sky while the new ones put the same star and planet on axis.
    const yaw=([x,y,z])=>[z,y,-x];
    night.rotate(new THREE.Matrix3().set(0,0,1,0,1,0,-1,0,0));
    samples.previous=sample(star);
    samples.turnedStar=sample(yaw(star));
    samples.turnedPlanet=sample(yaw(planet));
    night.rotate();
    samples.reset=sample(star);
    samples.error=gl.getError();
    material.dispose();mesh.geometry.dispose();night.dispose();renderer.dispose();
    return samples;
  };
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
  const basis=observerFrame(-23,-10);
  const sky={...lunarSky(1,0,basis),night:nightFrame(1,0,basis),moonlight:0};
  const aim=id=>sightline(id,1,0,basis,sky);
  const star=aim('Sirius'),planet=aim('Jupiter'),below=aim('Vénus');
  const s=await page.evaluate(input=>window.probe(input),{basis,sun:sky.sun,moon:sky.moon,star,planet,below});
  assert.deepEqual(errors,[]);
  assert.equal(s.error,0);
  // Undo the software renderer's display transfer, then encode like the
  // shader probe. Allow one 8-bit code for differences in float precision.
  function expected(ray,space=false,moonlight=0,focal=8000){
    const rgb=[0,0,0];
    drawDiscs(rgb,0,{...sky,moonlight},...ray,focal,space);
    return rgb.map(v=>Math.round(v*v/(6*255)));
  }
  function same(a,b){
    assert.ok(a.every((v,i)=>Math.abs(v-b[i])<=1),a+' vs '+b);
  }
  same(s.star.peak,expected(star));
  same(s.planet.peak,expected(planet));
  same(s.moonlit.peak,expected(star,false,1));
  same(s.orbit.peak,expected(below,true));
  assert.ok(s.star.peak[2]>100&&s.planet.peak[0]>100&&s.orbit.peak[0]>150);
  for(const [sample,[x,y,z],focal] of [[s.star,star,8000],[s.wide,star,500],[s.planet,planet,8000]]){
    const r=focal*Math.hypot(x,y);
    const next=[x+y/r,y-x/r,z].map(c=>c/Math.hypot(1,1/focal));
    same(sample.next,expected(next,false,0,focal));
    assert.ok(sample.next[0]>0&&sample.next[0]<sample.peak[0]);
    assert.deepEqual(sample.edge,[0,0,0]);
  }
  for(const sample of [s.day,s.below,s.lunarMask,s.solarMask,s.previous])
    assert.deepEqual(sample.peak,[0,0,0]);
  same(s.eclipse.peak,s.star.peak.map(x=>.53*x));
  same(s.wide.peak,s.star.peak);
  same(s.turnedStar.peak,s.star.peak);
  same(s.turnedPlanet.peak,s.planet.peak);
  same(s.reset.peak,s.star.peak);
  console.log(JSON.stringify({Sirius:s.star.peak,Jupiter:s.planet.peak,Venus:s.orbit.peak,error:s.error}));
} finally {await browser.close();}
