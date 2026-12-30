import {test} from 'node:test';
import {equal,ok,throws} from 'node:assert/strict';
import {worldFrame} from '../examples/descent/world.js';
import {lunarSky} from '../src/lunar-sky.js';
import {createGameSky,createSkyProbe} from '../examples/descent/game-sky.js';
import {Color,MeshStandardMaterial,Scene,PerspectiveCamera,WebGLCoordinateSystem} from 'three';
import {gameTread} from '../examples/descent/game-tread.js';
import {distantRelief,gameMeadow} from '../examples/descent/game-landscape.js';

test('a game and the explorer share lunar cloud cover, even after seeking or pausing',()=>{
  const {basis}=worldFrame(-50,-75);
  const sky=lunarSky(1,5.25,basis);
  let frame=0,target='game',fail=false;
  const renderer={
    extensions:{has:()=>true},
    setRenderTarget:t=>{target=t;},getRenderTarget:()=>target,
    render(){
      frame++;
      if(fail)throw new Error('device lost');
    },
  };
  const air=createGameSky(renderer,basis);
  try{
    equal(air.update(sky,41200),true);
    equal(target,'game');
    equal(air.update(sky,41200),false);
    ok(air.transmission>.9);
    equal(frame,1);
    equal(air.update(sky,0),true);
    ok(air.transmission<.1);
    equal(air.update(lunarSky(1,15,basis),0),true);
    equal(frame,3);
    fail=true;
    throws(()=>air.update(sky,600),/device lost/);
    equal(target,'game');
    fail=false;
    equal(air.update(sky,600),true);
    equal(frame,5);
    const texture=air.texture;
    throws(()=>air.setHeight(NaN),RangeError);
    equal(air.setHeight(128),false);
    equal(air.update(sky,600),false);
    equal(air.update(sky,606),true);
    equal(air.texture,texture);
    equal(texture.image.width,512);
    equal(texture.image.height,128);
    equal(air.setHeight(192),true);
    equal(air.update(sky,606),true);
    equal(texture.image.height,192);
    equal(air.setHeight(128),false);
    equal(air.update(sky,606),false);
    equal(texture.image.height,192);
    equal(frame,7);
  }finally{air.dispose();}
});

test('the sky probe filters one panorama into reusable, energy-preserving roughness levels',()=>{
  let target='game',face=2,mip=1,frames=0,fail=false,disposed=0;
  const renderer={
    extensions:{has:()=>true},coordinateSystem:WebGLCoordinateSystem,xr:{enabled:true},
    getRenderTarget:()=>target,getActiveCubeFace:()=>face,getActiveMipmapLevel:()=>mip,
    setRenderTarget(t,f,m){target=t;face=f;mip=m;},
    render(mesh){
      if(fail)throw new Error('device lost');
      if(!frames)target.addEventListener('dispose',()=>disposed++);
      equal(target.texture,probe.texture);
      equal(face,frames%6);
      equal(mip,Math.floor(frames/6)%6);
      equal(target.viewport.z,128>>mip);
      equal(target.viewport.w,128>>mip);
      const {kernel,ground,sharp,nadirSky}=mesh.material.uniforms;
      equal(nadirSky.value,panorama);
      equal(sharp.value,mip===0);
      ok(ground.value.equals(sol));
      let total=0;
      const k=kernel.value;
      for(let i=0;i<k.length;i+=4){
        ok(k[i+2]>=0&&k[i+3]>=0);
        ok(Math.abs(Math.hypot(k[i],k[i+1],k[i+2])-1)<1e-6);
        total+=k[i+3];
      }
      ok(Math.abs(total-1)<1e-6);
      frames++;
    },
  };
  const sol=new Color(.2,.3,.4),panorama={},probe=createSkyProbe(renderer,panorama);
  try{
    const texture=probe.texture;
    equal(texture.isPMREMTexture,true);
    equal(texture.mipmaps.length,6);
    probe.update(sol);
    fail=true;
    throws(()=>probe.update(sol),/device lost/);
    equal(target,'game');
    equal(renderer.xr.enabled,true);
    equal(face,2);
    equal(mip,1);
    fail=false;
    probe.update(sol.multiplyScalar(.5));
    equal(probe.texture,texture);
    equal(frames,72);
    equal(disposed,0);
  }finally{probe.dispose();}
  equal(disposed,1);
});

test('the distant landscape leaves the player area open and follows the planetary survey',()=>{
  const site=worldFrame(0,0),mesh=distantRelief(site,28);
  const {position,normal,altitude}=mesh.attributes;
  let highest=0,lowest=0;
  for(const i of new Set(mesh.index.array)){
    const x=position.getX(i),z=position.getZ(i);
    ok(Math.max(Math.abs(x),Math.abs(z))>27.96);
    ok(normal.getY(i)>0);
    if(i%439===0&&Math.hypot(x,z)<200)ok(Math.abs(altitude.getX(i)-site.height(x,z))<.1);
    highest=Math.max(highest,altitude.getX(i));
    lowest=Math.min(lowest,altitude.getX(i));
  }
  ok(highest>1000&&lowest<0);
  mesh.dispose();
});


test('the meadow uses actual local tile heights and leaves missing cells empty',()=>{
  const height=(x,z)=>Math.abs(x)>14||Math.abs(z)>14?null:.02*x+.03*z;
  const meadow=gameMeadow({latitude:0,longitude:0,seed:1,height});
  try{
    const camera=new PerspectiveCamera(55,1,.05,400);
    camera.position.set(0,2,4);
    camera.lookAt(0,0,0);
    meadow.light([0,1,0],.85);
    meadow.animate(10,camera);
    let count=0;
    for(const blade of meadow.group.children){
      const {attributes:{foot},instanceCount}=blade.geometry;
      for(let i=0;i<instanceCount;i++){
        const y=height(foot.getX(i),foot.getZ(i));
        ok(y!==null&&Math.abs(foot.getY(i)-y)<1e-5);
        count++;
      }
    }
    ok(count>50);
  }finally{meadow.dispose();}
});

test('the game receives precipitation and snow from the same Nadir column',t=>{
  const site=worldFrame(31,20),sky=lunarSky(1,11,site.basis);
  const scene=new Scene(),camera=new PerspectiveCamera();
  camera.position.set(0,2,0);
  const air=createGameSky({extensions:{has:()=>false},getRenderTarget(){},setRenderTarget(){},render(){}},
    site.basis,{latitude:31,longitude:20});
  t.after(()=>air.dispose());
  air.update(sky,0);
  const rain=()=>air.precipitation(scene,camera,0,640,360,false);
  const fall=rain(),surface=air.surface;
  ok(fall.snow>0&&fall.rain===0);
  ok(surface.freshSnow.value.x>0&&surface.pack>0);
  equal(surface.freshSnow.value.y,site.height(0,0));
  equal(scene.children.length,1);
  air.precipitation(scene,camera,0,640,360,true);
  equal(scene.children[0].visible,false);
  rain();
  equal(scene.children[0].visible,true);
  equal(surface.accumulation,0);
  camera.position.y=2000;
  rain();
  equal(surface.freshSnow.value.y,site.height(0,0));
  air.update(sky,30);
  const once=surface.accumulation;
  ok(once>0);
  air.update(sky,30);
  equal(surface.accumulation,once);
});

test('the same load leaves imprints on game terrain until snowfall covers them',t=>{
  const material=new MeshStandardMaterial(),scene=new Scene(),camera=new PerspectiveCamera();
  const weather={pack:.12,accumulation:0};
  const surface=(x,z,normal)=>{normal?.set([0,1,0]);return 2;};
  const patch=gameTread({latitude:32,longitude:21,scene,material,surface,weather,available:()=>true});
  t.after(()=>{patch.dispose();material.dispose();});
  const soles=[-1,1].map(side=>({side,motion:0,slope:0,bank:0,progress:.4,resting:true,
    heel:{x:side*.09,y:0,z:-.09},ball:{x:side*.09,y:0,z:.12}}));
  patch.appuis.update(0,0,4,0,0,1,soles);
  equal(patch.tracks.count,0);
  patch.appuis.update(0,0,1.99,1,0,1,soles);
  equal(patch.tracks.count,2);
  equal(patch.tracks.last.material,'snow');
  ok(patch.tracks.depthAt(.09,0)>0);
  camera.position.y=40;
  weather.accumulation=.15;
  patch.update(camera);
  equal(patch.tracks.count,0);
  equal(patch.tracks.cover,.15);
  patch.update(camera);
  equal(patch.tracks.cover,.15);
});
