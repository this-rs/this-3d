import {stepRoute} from './step-route.js';
import {createWalker,advanceWalker} from './walk.js';
import {MOTION_STEP as dt} from '../../src/motion.js';

export function stepSite(hash){
  if(hash==='#course-eau'||hash==='#marche-eau')return hash.slice(1);
  if(hash.startsWith('#pas-')&&stepRoute(hash.slice(5)))return hash.slice(5);
}

// Walk past the stationary lens with the ordinary inertial controller.
// The actor, shoes and ground advance at fixed simulation intervals,
// including all intermediate contacts on a slow rendering device.
export function stepTour(view,site,offset=0){
  if(site==='course-eau'||site==='marche-eau')return entryTour(view,site==='course-eau',offset);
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

// Both takes start on the same dry bank. Only the controls and lens
// are scripted. Load, contact timing and displaced water come from the
// live simulation, even when multiple ticks land in the same frame.
export const entryTimes={run:6,walk:8.1};
function entryTour(view,run,offset){
  const walk=createWalker(view.walkHeight,view.obstacles,{swim:true,inertia:true,contact:view.contact});
  const p={x:0,z:-41.5,yaw:0,heading:0,elapsed:offset,distance:0,thirdPerson:true,footContact:true};
  let tick=-1,print;
  const tour=t=>{
    const goal=Math.floor(t/dt+1e-8);
    if(goal<tick||!Number.isFinite(t)||t<0)throw new RangeError('Restart before seeking backwards');
    while(tick<goal){
      if(++tick)advanceWalker(walk,p,{forward:tick*dt<tour.walkDuration?1:0,run},dt);
      p.time=p.elapsed=offset+tick*dt;
      p.hydro=view.simulate(p).hydro;
      const mark=view.tracks.last;
      if(mark?.saturated&&mark.z<-46.45&&mark.z>-47.25)print=mark;
    }
    const smooth=x=>x<=0?0:x>=1?1:x*x*(3-2*x);
    const dive=smooth((-p.z-45.62)/1.44),hold=smooth((-p.z-47.16)/1.24);
    const mix=(a,b)=>a+(b-a)*hold;
    const aim=print??{x:0,z:-46.85};
    const x=mix(1.39-.60*dive,aim.x+.27),z=mix(p.z+.39-.77*dive,aim.z-.14);
    const elevation=mix(Math.max(.36,.49+view.walkHeight(p.x,p.z))-.68*dive,
      view.walkHeight(aim.x,aim.z)+.34);
    const groundCamera={x,z,elevation,pitch:mix(-.12-.21*dive,-.735),yaw:mix(1.28+.74*dive,2.05)};
    return {progress:1,look:{...p,pitch:0,groundCamera}};
  };
  tour.duration=run?entryTimes.run:entryTimes.walk;
  tour.walkDuration=tour.duration-2.4;
  return tour;
}
