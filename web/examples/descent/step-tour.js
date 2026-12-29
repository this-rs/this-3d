import {stepRoute} from './step-route.js';
import {createWalker,advanceWalker} from './walk.js';
import {MOTION_STEP as dt} from '../../src/motion.js';

export function stepSite(hash){
  if(hash.startsWith('#pas-')&&stepRoute(hash.slice(5)))return hash.slice(5);
}

// Walk past the stationary lens with the ordinary inertial controller.
// The actor, shoes and ground advance at fixed simulation intervals,
// including all intermediate contacts on a slow rendering device.
export function stepTour(view,site,offset=0){
  const {start:p,camera,controls,duration,walkDuration}=stepRoute(site);
  const walk=createWalker(view.walkHeight,view.obstacles,{swim:true,inertia:true,contact:view.contact});
  let tick=-1;
  const tour=t=>{
    const goal=Math.floor(t/dt+1e-8);
    while(tick<goal){
      if(++tick)advanceWalker(walk,p,controls((tick-1)*dt),dt);
      p.time=p.elapsed=offset+tick*dt;
      p.hydro=view.simulate(p).hydro;
    }
    return {progress:1,look:{...p,pitch:0,groundCamera:camera,thirdPerson:true}};
  };
  tour.duration=duration;
  tour.walkDuration=walkDuration;
  return tour;
}

// Track the moving feet from the side, easing to the original inspection
// lens as the walker leaves the prints behind. Narrow the actual frustum
// (including waterline and LOD calculations), never crop the framebuffer.
export function stepLens(look,progress,fov){
  const u=Math.min(1,progress),camera=look.groundCamera;
  const wide=.5+.5*Math.cos(Math.PI*u);
  const settle=Math.min(1,Math.max(0,(u-.4)/.45));
  const follow=1-settle*settle*(3-2*settle);
  const x=look.x+.85*Math.sin(camera.yaw),z=look.z+.85*Math.cos(camera.yaw);
  look.groundCamera={...camera,
    x:camera.x+(x-camera.x)*follow,z:camera.z+(z-camera.z)*follow,
    pitch:camera.pitch+(-.22-camera.pitch)*follow};
  return 360/Math.PI*Math.atan(Math.tan(Math.PI*fov/360)*(1+.55*wide));
}
