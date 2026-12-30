import test from 'node:test';
import {ok,equal,deepEqual,throws} from 'node:assert/strict';
import {Mesh,MeshStandardMaterial,Scene,ShaderLib,Vector3} from 'three';
import {daylightGLSL} from '../src/daylight.js';
import {lunarSky} from '../src/lunar-sky.js';
import {createSceneEffects} from '../src/scene-effects.js';
import {createSurf} from '../src/surf.js';
import {createSeaFlow} from '../examples/descent/sea-flow.js';
import {worldFrame} from '../examples/descent/world.js';
import {coastalWater} from '../examples/descent/game-coast.js';
import {gameLandscape} from '../examples/descent/game-landscape.js';
import {gameMaterials} from '../examples/descent/game-materials.js';
import {createGameSky,gameDisplay,dayToneGLSL,dayDiscsGLSL,incidentLight,panoramaGLSL} from '../examples/descent/game-sky.js';

test('a moving game camera samples the cloud shell at its actual elevation, including while paused',t=>{
  const site=worldFrame(31,20),sky=lunarSky(1,11,site.basis);
  const frames=[];
  const renderer={extensions:{has:()=>true},setRenderTarget(){},getRenderTarget(){},
    render(_,eye){frames.push(eye.position.clone());}};
  const air=createGameSky(renderer,site.basis,{latitude:31,longitude:20});
  t.after(()=>air.dispose());
  const day=air.surface.day,eye=new Vector3(3,2,-1);
  air.update(sky,0,eye);
  const ground=Math.max(0,site.height(0,0));
  equal(frames[0].y,ground+2);
  equal(day.nadirEyeAltitude.value,frames[0].y);
  ok(day.showerStrength.value>0);
  ok(day.dayObscuration.value>0);
  const blocked=incidentLight(day);
  eye.x+=2;
  equal(air.update(sky,0,eye),false);
  eye.y+=13000;
  equal(air.update(sky,0,eye),true);
  equal(frames.length,2);
  equal(frames[1].y,ground+eye.y);
  equal(day.dayObscuration.value,0);
  ok(incidentLight(day)>blocked);
  const clear=incidentLight(day);
  equal(air.update({...sky,solarEclipse:.01},0,eye),false);
  // A small change can reuse the panorama. Direct light updates now.
  ok(Math.abs(incidentLight(day)-clear*.99)<1e-9);
  air.update({...sky,solarEclipse:1},0,eye);
  equal(incidentLight(day),0);
});

test('both sides of a game coastline borrow the same sunlight, moonlight and extinction cells',t=>{
  const {basis}=worldFrame(-50,-75);
  const sky=lunarSky(1,5.25,basis);
  const air=createGameSky({extensions:{has:()=>true},getRenderTarget(){},setRenderTarget(){},render(){}},basis);
  t.after(()=>air.dispose());
  air.update(sky,41200);
  const day=air.surface.day;
  const water={id:'bay',kind:'water',segments:160,size:[320,320],depth:100,absorptionColor:'#021636'};
  const effects=createSceneEffects([water],new Map(),new Scene());
  t.after(()=>effects.dispose());
  const local=coastalWater(effects,water.id).material;
  throws(()=>effects.setWaterEnvironment(air.texture,{sun:day.sun}),TypeError);
  equal(local.uniforms.uWaterHasEnvironment.value,false);
  effects.setWaterEnvironment(air.texture,day);
  const landscape=gameLandscape({effects,waterId:water.id,center:[0,0,0],sea:'swell',extent:18,
    latitude:-50,longitude:-75},air,panoramaGLSL);
  t.after(()=>landscape.dispose());
  for(const material of [local,landscape.mesh.material]){
    equal(material.defines.NADIR_DAY,1);
    deepEqual(material.uniforms.uBedOverrides.value.toArray(),[0,1]);
    for(const key in day)equal(material.uniforms[key],day[key],key);
  }
  const ground=new MeshStandardMaterial({vertexColors:true});
  const release=gameMaterials([],{ground,surface:air.surface,latitude:-50,longitude:-75,images:null});
  t.after(()=>{release();ground.dispose();});
  const shader={...ShaderLib.physical,uniforms:{}};
  ground.onBeforeCompile(shader);
  for(const key in day)equal(shader.uniforms[key],day[key],key);
  // The shadow caster already contributes direct lunar light underfoot.
  ok(shader.fragmentShader.includes('PI*dayIndirect('));
  ok(!shader.fragmentShader.includes('getAmbientLightIrradiance( ambientLightColor )'));
  ok(shader.fragmentShader.includes('outgoingLight=localAir('));
  ok(!shader.fragmentShader.includes('#include <fog_fragment>'));
  // The flow may attach the volumetric crest after the sky is set.
  const flow=createSeaFlow(basis);
  effects.setWaterFlow(water.id,flow.sample,true,createSurf('storm',water,flow,null));
  const crest=effects.objects.get(water.id).children.find(m=>m.material?.defines?.NADIR_ROLLER)?.material;
  equal(crest?.defines.NADIR_DAY,1);
  for(const key in day)equal(crest.uniforms[key],day[key],key);
  ok(day.moonlight.value>0);
  const full=incidentLight(day);
  air.update(sky,0);
  ok(incidentLight(day)<full*.15);
  effects.setWaterEnvironment(null);
  equal(crest.defines.NADIR_DAY,undefined);
  equal(local.defines.NADIR_DAY,undefined);
  equal(local.uniforms.moonlight,undefined);
});

test('a direct draw and a linear composite share the explorer shoulder without altering Three',()=>{
  const material=new MeshStandardMaterial(),mesh=new Mesh(undefined,material);
  const original=material.onBeforeCompile,key=material.customProgramCacheKey();
  const restore=gameDisplay(mesh);
  const shader={...ShaderLib.physical};
  material.onBeforeCompile(shader);
  ok(daylightGLSL.includes(dayToneGLSL));
  ok(daylightGLSL.includes(dayDiscsGLSL));
  ok(shader.fragmentShader.includes(dayToneGLSL));
  ok(shader.fragmentShader.includes('#ifdef TONE_MAPPING'));
  ok(!shader.fragmentShader.includes('#include <tonemapping_fragment>'));
  restore();
  equal(material.onBeforeCompile,original);
  equal(material.customProgramCacheKey(),key);
  mesh.geometry.dispose();
  material.dispose();
});
