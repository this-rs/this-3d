import * as T from 'three';
import {createCinematic} from '../../presentation/cinematic.js';
import track from './sequence.json' with {type:'json'};
import {casework} from './case.js';
import {movement} from './movement.js';
import {createMechanics} from './mechanics.js';
import {finishes,desktop,crystalLip} from './light.js';
import {shadowCache} from './shadow.js';
import {viewfinder} from './lens.js';

export {adapter} from './adapter.js';
export {advanceInspectionFrame} from './mechanics.js';
export const sequence=createCinematic(track);

export function createStudio(canvas,{shadows=true,depthOfField=true,cacheShadows=true}={}){
  const context=canvas.getContext('webgl2',{alpha:false,powerPreference:'high-performance'});
  if(!context?.getExtension('EXT_color_buffer_float')&&!context?.getExtension('EXT_color_buffer_half_float'))
    throw Error('HDR rendering is unavailable');
  const renderer=new T.WebGLRenderer({canvas,context,alpha:false});
  renderer.debug.onShaderError=(gl,program)=>{
    throw Error(gl.getProgramInfoLog(program)||'WebGL shader failed to link');
  };
  renderer.info.autoReset=false;
  renderer.shadowMap.enabled=shadows;
  renderer.shadowMap.type=T.PCFShadowMap;
  const scene=new T.Scene(),camera=new T.PerspectiveCamera(30,16/9,8,340);
  const {materials,noise,handAxes}=finishes();
  const mechanism=movement(materials,handAxes);
  const mechanics=createMechanics();
  scene.add(mechanism.group,casework(materials));
  // Draw hands, bridges and train ahead of the large plates so the
  // depth test can reject hidden metal before evaluating the BRDF.
  scene.traverse(o=>{
    if(!o.isMesh||o.material.transparent)return;
    o.castShadow=o.receiveShadow=true;
    o.geometry.computeBoundingBox();
    const box=o.geometry.boundingBox;
    o.renderOrder=-(box.min.z+box.max.z);
  });
  scene.add(desktop(noise),crystalLip());
  const key=new T.DirectionalLight(0xffeed9,3.0);
  key.position.set(-32,14,42);
  key.castShadow=shadows;
  key.shadow.mapSize.setScalar(2048);
  Object.assign(key.shadow.camera,{left:-32,right:32,top:32,bottom:-32,near:1,far:110});
  key.shadow.camera.updateProjectionMatrix();
  key.shadow.normalBias=.021;
  key.shadow.bias=-.000065;
  key.shadow.radius=4.5;
  key.shadow.autoUpdate=false;
  scene.add(key,new T.HemisphereLight(0xdce9ff,0xa26b35,.57));
  const cache=shadows&&cacheShadows?shadowCache(renderer,scene,key,mechanism.moving):null;
  const samples=context.getInternalformatParameter(context.RENDERBUFFER,context.RGBA16F,context.SAMPLES);
  const frame=new T.WebGLRenderTarget(1,1,{
    type:T.HalfFloatType,samples:samples.includes(4)?4:0,depthTexture:new T.DepthTexture(1,1)
  });
  const finder=viewfinder();
  let previous;
  const target=new T.Vector3(),offset=new T.Quaternion(),angles=new T.Euler();
  function prepare(tick,yaw,pitch,inspect){
    let shot;
    if(inspect){
      // Centre the two stones and the escape shaft. This is a separate
      // macro camera, independent of both playback and the film cuts.
      shot='Échappement';
      camera.position.set(-2.2,-22.3,23.5);
      camera.lookAt(-.32,-11.56,-.5);
      camera.rotateZ(-.46);
      camera.fov=12.5;
    }else{
      const sample=sequence.sample(tick);
      shot=sample.shot;
      camera.position.fromArray(sample.position).multiplyScalar(1000);
      camera.quaternion.fromArray(sample.rotation);
      camera.fov=sample.fov;
    }
    camera.aspect=canvas.width/canvas.height;
    camera.updateProjectionMatrix();
    // Overscan preserves the requested pixel density. The glass can look
    // just outside the original viewport near a grazing angle.
    const projection=camera.projectionMatrix.elements;
    projection[0]*=canvas.width/frame.width;
    projection[5]*=canvas.height/frame.height;
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    // Focus the sensor on the dial, the teeth or the balance spring.
    const z=shot==='Cadran'?1.5:shot==='Rouages' ? -.86 : -.56;
    camera.getWorldDirection(target);
    const focus=(z-camera.position.z)/target.z;
    target.multiplyScalar(focus).add(camera.position);
    offset.setFromEuler(angles.set(pitch,yaw,0,'YXZ'));
    camera.position.sub(target).applyQuaternion(offset).add(target);
    camera.quaternion.premultiply(offset);
    const pose=mechanics.sample(tick);
    if(!previous||pose.escape!==previous.escape||pose.balance!==previous.balance||pose.lever!==previous.lever){
      mechanism.setPose(pose);
      key.shadow.needsUpdate=true;
      previous=pose;
    }
    const aperture=shot==='Cadran'?1.28:inspect ? .32 : .76;
    return {shot,focus,aperture:depthOfField?aperture:0};
  }
  function expose(){
    renderer.info.reset();
    if(cache&&key.shadow.needsUpdate){
      cache.update();
      key.shadow.needsUpdate=false;
    }
    renderer.setRenderTarget(frame);
    renderer.render(scene,camera);
  }
  function draw(tick,yaw=0,pitch=0,inspect=false){
    const {shot,focus,aperture}=prepare(tick,yaw,pitch,inspect);
    expose();
    finder.present(renderer,frame,camera,focus,aperture);
    return shot;
  }
  // Sample an aperture with parallel optical axes. A matching off-axis
  // projection keeps every point on the focus plane fixed across samples.
  async function photo(tick,yaw=0,pitch=0,inspect=false){
    const {focus,aperture}=prepare(tick,yaw,pitch,inspect);
    const origin=camera.position.clone();
    const right=new T.Vector3(1,0,0).applyQuaternion(camera.quaternion);
    const up=new T.Vector3(0,1,0).applyQuaternion(camera.quaternion);
    const sum=new T.WebGLRenderTarget(canvas.width,canvas.height,{type:T.HalfFloatType,depthBuffer:false});
    const count=16;
    try{
      for(let i=0;i<count;i++){
        if(i%4===0)await new Promise(resolve=>requestAnimationFrame(resolve));
        if(renderer.getContext().isContextLost())throw Error('WebGL context lost');
        const radius=aperture*Math.sqrt((i+.5)/count),angle=i*2.39996323;
        const x=radius*Math.cos(angle),y=radius*Math.sin(angle);
        camera.position.copy(origin).addScaledVector(right,x).addScaledVector(up,y);
        const p=camera.projectionMatrix.elements;
        p[8]=-p[0]*x/focus;
        p[9]=-p[5]*y/focus;
        camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
        expose();
        finder.add(renderer,frame,camera,sum,i,count);
      }
      finder.present(renderer,frame,camera,focus,0,sum);
      return canvas.toDataURL('image/png');
    }finally{
      sum.dispose();
      camera.position.copy(origin);
      camera.updateProjectionMatrix();
    }
  }
  return {
    draw,photo,mechanics,
    resize(w,h){
      renderer.setSize(w,h,false);
      const pad=Math.ceil(.025*h);
      frame.setSize(w+2*pad,h+2*pad);
    },
    stats(){
      const {triangles,calls}=renderer.info.render;
      return {triangles,calls};
    },
    dispose(){
      const materials=new Set();
      scene.traverse(o=>{
        if(!o.isMesh)return;
        o.geometry.dispose();
        materials.add(o.material);
      });
      for(const m of materials){m.map?.dispose();m.dispose();}
      noise.dispose();finder.dispose();frame.dispose();cache?.dispose();key.shadow.dispose();renderer.dispose();
    }
  };
}
