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
  const {start:p,camera,controls,duration}=stepRoute(site);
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
  return tour;
}
