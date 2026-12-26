import * as THREE from 'three';
import {createCinematic} from '../../presentation/cinematic.js';
import sequence from './sequence.json' with {type:'json'};
import {createProbe} from './probe.js';
import {createMoonTexture} from './moon.js';
import {noiseTable,ringProfile,bakeClouds} from './textures.js';
import {skyFragment,skyVertex,polarRadius,sunRadius} from './sky.js';

export const flight = createCinematic(sequence);
export const cuts = sequence.shots.map(({id},i)=>({id,start:i?sequence.shots[i-1].end:0}));

// The probe uses metres in a local tracking frame. Distant ray intersections
// use planet radii to avoid subtracting astronomical distances in float32.
// These are three authored encounters, not an integration of Keplerian orbits.
function encounter(shot,u){
  if(shot==='Anneaux') return {
    planet:[.75,.21,-4.21], pole:[-.31,.92,.236], sun:[-.89,.23,.33],
    moon:[-1.21+.28*u,.53+.07*u,-3.28+.28*u,.088],
    position:[-6.1+1.6*u,-3.05+.6*u,0], rotation:[.24,-.62+.23*u,-.27+.11*u]
  };
  if(shot==='Survol') return {
    planet:[-1.6,.72,-7.76], pole:[.191,.96,.29], sun:[-.96,.16,.18],
    moon:[.25-.49*u,-.876+.038*u,-1.56,.815],
    position:[3.2-.55*u,1.75+.76*u,0], rotation:[.28,-.85+.36*u,.39-.68*u]
  };
  return {
    planet:[-.629-.318*u,-.08,-2.62], pole:[.19,.96,.29], sun:[.053,.168,-1],
    moon:[.54,.18,-1.44,.05],
    position:[3.4+1.86*u,-1.18-.26*u,0], rotation:[-.54,-.54-.37*u,.2+.14*u]
  };
}

// Fraction of a finite solar disc above the local tangent to the oblate limb.
// The gradient converts separation in stretched space back to an angle.
// The pole and sunlight directions are unit vectors.
export function solarVisibility(planet,pole,sun){
  const k=1/(polarRadius*polarRadius)-1;
  const p=planet.dot(pole), s=sun.dot(pole);
  const t=(planet.dot(sun)+k*p*s)/(1+k*s*s);
  if(t<=0)return 1;
  const x=t*sun.x-planet.x, y=t*sun.y-planet.y, z=t*sun.z-planet.z;
  const axial=t*s-p;
  const r2=x*x+y*y+z*z+k*axial*axial;
  if(r2===0)return 0;
  const gradient=Math.sqrt(1+k*(1+k)*axial*axial/r2);
  const d=(Math.sqrt(r2)-1)/(t*gradient*sunRadius);
  if(d<=-1)return 0;
  if(d>=1)return 1;
  return .5+(Math.asin(d)+d*Math.sqrt(1-d*d))/Math.PI;
}

export function createFlight(canvas,{fine=true}={}){
  const renderer=new THREE.WebGLRenderer({canvas,antialias:true,alpha:false});
  renderer.toneMapping=THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure=1.07;
  renderer.shadowMap.enabled=true;
  renderer.shadowMap.type=THREE.PCFShadowMap;
  const camera=new THREE.PerspectiveCamera(38,16/9,.1,120);
  const scene=new THREE.Scene();
  const lattice=noiseTable();
  const clouds=bakeClouds(renderer,lattice,fine?3072:1536);
  // Submit the cloud bake while the CPU generates the other atlases.
  renderer.getContext().flush();
  const rings=ringProfile(), rock=createMoonTexture();
  const uniforms={
    orientation:{value:new THREE.Matrix3()},lens:{value:new THREE.Vector2()},
    planet:{value:new THREE.Vector3()},pole:{value:new THREE.Vector3()},
    sun:{value:new THREE.Vector3()},moon:{value:new THREE.Vector4()},
    lattice:{value:lattice},clouds:{value:clouds.texture},rings:{value:rings},rock:{value:rock},
    spin:{value:0}, pixel:{value:0}, sunVisibility:{value:1}
  };
  // A separate program keeps the close-up crater loop out of the distant
  // views. Both programs sample the same atlases at their native resolution.
  const skyMaterial=near=>new THREE.ShaderMaterial({
    vertexShader:skyVertex,fragmentShader:skyFragment,uniforms,depthWrite:false,
    defines:{NEAR_MOON:near?1:0}
  });
  const distantSky=skyMaterial(false),nearSky=skyMaterial(true);
  const backdrop=new THREE.Mesh(new THREE.PlaneGeometry(2,2),distantSky);
  backdrop.frustumCulled=false;
  // Draw at far depth after the probe. Early Z can skip the covered sky
  // while MSAA still resolves the silhouette and thin antenna supports.
  backdrop.renderOrder=10;
  const probe=createProbe();
  const light=new THREE.DirectionalLight(0xffeed9,4.2);
  light.castShadow=true;
  light.shadow.mapSize.setScalar(fine?1024:512);
  Object.assign(light.shadow.camera,{left:-8,right:8,bottom:-8,top:8,near:1,far:48});
  light.shadow.camera.updateProjectionMatrix();
  light.shadow.normalBias=.012;
  light.shadow.bias=-.00015;
  light.shadow.radius=.8;
  const fill=new THREE.HemisphereLight(0xcedff6,0x7d8ba6);
  const rim=new THREE.DirectionalLight(0xffe6c6);
  scene.add(backdrop,probe,light,light.target,fill,rim);

  // All casters and the directional light depend only on the timeline.
  // Panning a paused frame leaves the depth map unchanged.
  light.shadow.autoUpdate=false;
  let shadowTick, firstDraw=true;
  const center=new THREE.Vector3(),orbit=new THREE.Quaternion(),angles=new THREE.Euler();
  function draw(tick,yaw=0,pitch=0,inspect=false){
    const sample=flight.sample(tick);
    const start=cuts.find(c=>c.id===sample.shot).start;
    const frame=encounter(sample.shot,(tick-start)/300);
    probe.position.fromArray(frame.position);
    probe.rotation.fromArray(frame.rotation);
    const planet=uniforms.planet.value.fromArray(frame.planet);
    const sun=uniforms.sun.value.fromArray(frame.sun).normalize();
    uniforms.moon.value.fromArray(frame.moon);
    const closeUp=frame.moon[3]>.5;
    const pole=uniforms.pole.value.fromArray(frame.pole).normalize();
    uniforms.spin.value=tick/110000;

    const visible=solarVisibility(planet,pole,sun);
    uniforms.sunVisibility.value=visible;
    light.intensity=4.2*visible;
    light.target.position.copy(probe.position);
    light.position.copy(probe.position).addScaledVector(sun,24);
    // Reflected light follows the visible dayside, even during inspection.
    rim.position.copy(planet).normalize();
    const phase=.5-.5*rim.position.dot(sun);
    rim.intensity=.49+16*phase/planet.lengthSq();
    fill.intensity=.56+.34*phase;
    camera.position.fromArray(sample.position);
    camera.quaternion.fromArray(sample.rotation);
    if(inspect){
      center.set(0,0,-.55).applyQuaternion(probe.quaternion).add(probe.position);
      camera.position.set(1.7,1.8,7.35).applyQuaternion(probe.quaternion).add(center);
      camera.position.sub(center).applyEuler(angles.set(pitch,yaw,0,'YXZ')).add(center);
      camera.lookAt(center);
    }else if(yaw || pitch){
      orbit.setFromEuler(angles.set(pitch,yaw,0,'YXZ'));
      camera.position.sub(probe.position).applyQuaternion(orbit).add(probe.position);
      camera.quaternion.premultiply(orbit);
    }
    camera.fov=sample.fov;
    camera.aspect=canvas.width/canvas.height;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    const halfHeight=Math.tan(sample.fov*Math.PI/360);
    uniforms.orientation.value.setFromMatrix4(camera.matrixWorld);
    uniforms.lens.value.set(camera.aspect*halfHeight,halfHeight);
    uniforms.pixel.value=2*halfHeight/canvas.height;
    // Some drivers defer compilation until the first draw. Warm the other
    // variant on a single pixel before the initial clear, with shadows off.
    if(firstDraw){
      firstDraw=false;
      backdrop.material=closeUp ? distantSky : nearSky;
      probe.visible=false;
      renderer.setScissor(0,0,1,1);
      renderer.setScissorTest(true);
      renderer.render(scene,camera);
      renderer.setScissorTest(false);
      probe.visible=true;
    }
    backdrop.material=closeUp ? nearSky : distantSky;
    // A fully eclipsed light has no direct contribution. Do allocate the
    // initial map for a seek directly into the eclipse, even in darkness.
    const updateShadow=!light.shadow.map || (light.intensity>0 && shadowTick!==tick);
    light.shadow.needsUpdate=updateShadow;
    renderer.render(scene,camera);
    if(updateShadow)shadowTick=tick;
    return sample.shot;
  }
  return {
    draw, resize:(width,height)=>renderer.setSize(width,height,false),
    dispose(){
      for(const resource of [lattice,rings,rock,clouds,light.shadow,nearSky,distantSky])resource.dispose();
      scene.traverse(node=>{
        if(!node.isMesh)return;
        node.geometry.dispose();
        if(node===backdrop)return;
        node.material.map?.dispose();
        node.material.dispose();
      });
      renderer.dispose();
    }
  };
}
