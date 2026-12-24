import * as THREE from 'three';
import {createSwell} from './swell.js';
import {cloudVolume,rippleMap} from './sea-noise.js';
import {createCoast} from './sea-coast.js';
import {screenVertex,bakeSky} from './sea-sky.js';
import {backdrop,seaVertex,seaFragment} from './sea-water.js';

const skies={
  sunset:{elevation:.054,cover:.073,light:[1.35,.455,.115],haze:[.86,.34,.15],zenith:[.025,.063,.151],water:[.012,.057,.073]},
  day:{elevation:.39,cover:.024,light:[.91,.85,.77],haze:[.62,.75,.91],zenith:[.038,.164,.46],water:[.006,.095,.134]},
  squall:{elevation:.21,cover:.263,light:[.108,.114,.135],haze:[.216,.251,.302],zenith:[.058,.113,.154],water:[.004,.036,.055]},
};
const modes=['beauty','surface','foam'];

/** Draw an ocean at the caller's current drawing-buffer resolution. */
export function createOceanView({renderer,quality='high'}){
  if(!renderer?.isWebGLRenderer||!['low','high'].includes(quality))throw new TypeError('Expected WebGLRenderer and low or high quality');
  const high=quality==='high';
  const camera=new THREE.PerspectiveCamera(44,1,.05,2100);
  const scene=new THREE.Scene();
  const coast=createCoast(),vapour=cloudVolume(),ripples=rippleMap();
  const panorama=new THREE.WebGLRenderTarget(high?3072:1536,high?768:384,{
    depthBuffer:false,generateMipmaps:true,minFilter:THREE.LinearMipmapLinearFilter
  });
  const vectors=n=>Array.from({length:24},()=>n===4?new THREE.Vector4():new THREE.Vector3());
  const state={
    coast:coast.texture,vapour,ripples,panorama:panorama.texture,
    sun:new THREE.Vector3(),sunlight:new THREE.Vector3(),zenith:new THREE.Vector3(),
    water:new THREE.Vector3(),haze:new THREE.Vector3(),cloudCover:0,
    size:new THREE.Vector2(),rayMatrix:new THREE.Matrix4(),
    wave:vectors(4),phase:vectors(3),mode:0,seconds:0,wind:0,yaw:0,
  };
  const uniforms=Object.fromEntries(Object.entries(state).map(([k,value])=>[k,{value}]));
  const plane=new THREE.PlaneGeometry(2,2);
  function screen(fragmentShader){
    const material=new THREE.ShaderMaterial({uniforms,vertexShader:screenVertex,fragmentShader,
      defines:{CLOUD_STEPS:high?32:17},depthTest:false,depthWrite:false,toneMapped:false});
    const mesh=new THREE.Mesh(plane,material);
    mesh.frustumCulled=false;
    return mesh;
  }
  const sky=screen(bakeSky),background=screen(backdrop);
  background.renderOrder=-1;
  // 345 × 189 vertices in the larger grid still use 16-bit indices.
  const geometry=new THREE.PlaneGeometry(1,1,high?344:224,high?188:148);
  const material=new THREE.ShaderMaterial({uniforms,vertexShader:seaVertex,fragmentShader:seaFragment,
    side:THREE.DoubleSide,toneMapped:false});
  const ocean=new THREE.Mesh(geometry,material);
  ocean.frustumCulled=false;
  scene.add(background,ocean);

  let cachedWeather,field,disposed=false;
  const invalidate=()=>{cachedWeather=undefined;};
  renderer.domElement.addEventListener('webglcontextrestored',invalidate);
  function illuminate(weather){
    const {elevation,cover,light,haze,zenith,water}=skies[weather];
    const c=Math.cos(elevation);
    state.sun.set(.25708*c,Math.sin(elevation),-.96639*c).normalize();
    state.sunlight.fromArray(light);
    state.haze.fromArray(haze);
    state.zenith.fromArray(zenith);
    state.water.fromArray(water);
    uniforms.cloudCover.value=cover;
    const target=renderer.getRenderTarget();
    try{
      renderer.setRenderTarget(panorama);
      renderer.render(sky,camera);
    }finally{
      renderer.setRenderTarget(target);
    }
    cachedWeather=weather;
  }

  return {
    render({time=0,wind=10,weather='sunset',mode='beauty',yaw=0,pitch=-.06}={}){
      if(disposed)throw new Error('Ocean view disposed');
      if(!Object.hasOwn(skies,weather)||!modes.includes(mode)||![time,yaw,pitch].every(Number.isFinite)||
        time<0||time>1e7||Math.abs(pitch)>.48)throw new RangeError('Invalid ocean view');
      if(!field||wind!==uniforms.wind.value){
        field=createSwell({wind});
        uniforms.wind.value=wind;
        field.waves.forEach(({kx,kz,amplitude,steepness},i)=>{
          state.wave[i].set(kx,kz,amplitude,steepness/Math.hypot(kx,kz));
        });
      }
      field.waves.forEach(({omega,phase},i)=>{
        state.phase[i].set((phase-time*omega)%(2*Math.PI),Math.cos(.46*omega),Math.sin(.46*omega));
      });
      uniforms.seconds.value=time%4096;
      uniforms.mode.value=modes.indexOf(mode);
      yaw%=2*Math.PI;
      uniforms.yaw.value=yaw;
      renderer.getDrawingBufferSize(state.size);
      camera.aspect=state.size.x/state.size.y;
      camera.fov=Math.min(68,Math.max(44,THREE.MathUtils.radToDeg(2*Math.atan(.38/camera.aspect))));
      camera.position.set(0,2.7+.12*Math.max(0,wind-13),0);
      camera.rotation.set(pitch,-yaw,0,'YXZ');
      camera.updateProjectionMatrix();
      state.rayMatrix.makeRotationFromEuler(camera.rotation).multiply(camera.projectionMatrixInverse);
      if(weather!==cachedWeather)illuminate(weather);
      renderer.render(scene,camera);
    },
    dispose(){
      if(disposed)return;
      disposed=true;
      renderer.domElement.removeEventListener('webglcontextrestored',invalidate);
      for(const item of [coast,vapour,ripples,panorama,sky.material,background.material,plane,geometry,material])item.dispose();
    },
  };
}
