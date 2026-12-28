import {lookWindow} from './relay-look.js';
import {sceneStart} from './scene-start.js';
import {snowWalk} from './snow-walk.js';
import {planetKernel} from './planet-kernel.js';
// Offscreen entry point. Only this bundle runs in the isolated renderer.
// Geometry, HDR, water, atmosphere, animation and MSAA are those of flight.js.
import {Quaternion} from 'three';
import {createDescent} from './flight.js';
import {worldFrame} from './world.js';
import {createWalker} from './walk.js';
import {advanceRelay} from './relay-steps.js';
import {createOrbit} from './orbit.js';

const canvas=document.createElement('canvas');
let view,walk,pose,generation,base,time=0,width,height,guarded,device,preset;
function reset(s){
  walk=createWalker(view.walkHeight,view.obstacles,{swim:true,inertia:true,contact:view.contact});
  pose={...view.spawn,elapsed:0,distance:0,heading:s.yaw};
  preset=sceneStart(s.scene,view);
  time=preset?.time??0;
  if(preset){
    Object.assign(pose,{x:preset.x,z:preset.z,heading:preset.heading??s.yaw});
    if(preset.snow&&!s.resume){
      Object.assign(pose,snowWalk(view,walk));
      time=pose.elapsed;
    }
  }else if(s.swim&&view.origin.home)Object.assign(pose,{x:0,z:-61,heading:0});
  if(s.resume){
    const [x,z,heading]=s.resume;
    if(Number.isFinite(view.walkHeight(x,z)))Object.assign(pose,{x,z,heading});
  }
  base=createOrbit(view.origin);
  base.focus(worldFrame());
  generation=s.generation;
  width=height=undefined;
}

globalThis.renderNadir=async s=>{
  const site=worldFrame(s.lat,s.lon);
  if(!view){
    view=await createDescent(canvas,site);
    reset(s);
  }else if(s.progress>.11&&(site.lat!==view.origin.lat||site.lon!==view.origin.lon)){
    const old=view;
    view=await old.travel(site);
    old.dispose();
    reset(s);
  }else if(generation!==s.generation)reset(s);
  const border=lookWindow(s);
  if(width!==s.w||height!==s.h||guarded!==!!border){
    guarded=!!border;
    if(border){
      // Draw real peripheral pixels at unchanged focal length and density.
      const h=s.h+2*border.y;
      view.resize(s.w+2*border.x,h);
      view.camera.fov=360/Math.PI*Math.atan(h/(2*border.focal));
      view.camera.updateProjectionMatrix();
    }else view.resize(s.w,s.h);
    width=s.w;height=s.h;
  }
  const orbit=base.pose.clone().multiply(new Quaternion().fromArray(s.orbit)).normalize().toArray();
  const wetsuit=preset?.wetsuit??s.swim;
  if(s.progress===1)time=advanceRelay(view,walk,pose,time,s.steps,wetsuit);
  else time=s.time;
  const stats=view.draw(s.progress,{...pose,time,weatherTime:s.weatherTime,yaw:s.yaw,pitch:s.pitch,
    thirdPerson:s.third,detail:preset?.detail??(s.swim ? .36 : 0),wetsuit,footContact:s.progress===1,orbit});
  pose.hydro=stats.hydro;
  const gl=canvas.getContext('webgl2');
  if(gl.isContextLost()||gl.getError()!==gl.NO_ERROR)throw new Error('WebGL 2 draw failed');
  if(device===undefined){
    const ext=gl.getExtension('WEBGL_debug_renderer_info');
    device=ext?gl.getParameter(ext.UNMASKED_RENDERER_WEBGL):'';
  }
  const driver=/llvmpipe/i.test(device)?'llvmpipe':/SwiftShader/i.test(device)?'SwiftShader':undefined;
  const meta={driver,look:guarded,pitch:view.camera.rotation.x,
    terrain:planetKernel?'rust-wasm':'js',software:/SwiftShader|llvmpipe|software/i.test(device),hdr:view.hdr,
    coasting:!!pose.coasting,samples:gl.getParameter(gl.SAMPLES),x:pose.x,z:pose.z,heading:pose.heading,progress:s.progress,
    clearance:stats.clearance,wet:stats.wet,under:stats.under,swimming:stats.swimming,snowy:stats.snowy};
  return {meta,png:canvas.toDataURL('image/png').split(',')[1]};
};
