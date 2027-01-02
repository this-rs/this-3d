import {sceneStart} from './scene-start.js';
import {createWalker,advanceWalker} from './walk.js';

export const crossingDuration=22;
const landing=5.6;
function ease(time,start,end){
  const u=Math.min(1,Math.max(0,(time-start)/(end-start)));
  return u*u*(3-2*u);
}

// One continuous take. Only the controls and camera are scripted. Walk,
// immersion, stroke, dive depth and ascent use the interactive simulation.
export function createCrossing(view,{footContact=true}={}){
  const walk=createWalker(view.groundAt,view.obstacles,{swim:true,inertia:true});
  const p={x:0,z:-36,yaw:0,heading:0,elapsed:0,distance:0,thirdPerson:true,wetsuit:true};
  let step=-1;
  return function advance(t){
    if(!Number.isFinite(t)||t<0)throw new RangeError('Expected seconds from the start of the crossing');
    const time=Math.min(t,crossingDuration);
    const frame=Math.max(0,Math.floor((time-landing)*60+1e-8));
    if(frame<step)throw new RangeError('Restart the crossing before seeking backwards');
    // Tick at 60 Hz even when still frames are requested seconds apart.
    // The camera is free to orbit without redirecting the propulsive force.
    while(step<frame){
      p.elapsed=++step/60;
      const now=landing+p.elapsed,{x,z}=p;
      p.time=now;
      p.dive=now>=14.5&&now<16.45?1:now>=16.93&&now<21?-1:0;
      const run=ease(now,7.25,8.05);
      p.moving=step>0&&walk(p,{forward:1,run},1/60);
      const travel=Math.hypot(p.x-x,p.z-z);
      p.pace=travel*60;
      p.distance+=travel;
      p.hydro=view.simulate({...p,footContact:footContact&&time>=landing}).hydro;
    }
    const side=ease(time,4.92,8.42);
    const overhead=ease(time,10.05,12.58)-ease(time,13.42,15.46);
    const underwater=ease(time,13.42,16.3);
    const finish=ease(time,18.05,21.98);
    const yaw=1.1*side-.87*overhead+.54*underwater-.85*finish;
    const pitch=.115*side-1.11*overhead+.13*underwater-.145*finish;
    const detail=.23*side-.23*overhead+.11*underwater+.08*finish;
    return {progress:Math.min(1,time/landing),look:{...p,time:t,yaw,pitch,detail}};
  };
}

// A real walk out of the lake. Only steering and framing are scripted.
// Time, momentum, film and all surface fields survive manual takeover.
export const exitDuration=8.9;
export function createWaterExit(view){
  const walk=createWalker(view.walkHeight,view.obstacles,{swim:true,inertia:true,contact:view.contact});
  const p={...sceneStart('#sortie'),thirdPerson:true,elapsed:0,distance:0};
  let step=-1;
  return function advance(time){
    if(!Number.isFinite(time)||time<0)throw new RangeError('Expected seconds from the start of the exit');
    const frame=Math.floor(Math.min(exitDuration,time)*60+1e-8);
    if(frame<step)throw Error('Restart the exit before seeking backwards');
    while(step<frame){
      ++step;
      // A short stop in the shallows separates the trailing returns
      // from new footfalls. Let drag slow the swimmer, without teleporting.
      const forward=step<211||(step>=289&&step<468);
      if(step)advanceWalker(walk,p,{forward:forward?1:0,run:false},1/60);
      p.time=p.elapsed=step/60;
      p.hydro=view.simulate(p).hydro;
    }
    const focus=ease(time,.65,2.1)-ease(time,5.15,7.7);
    const side=ease(time,2.25,4.45)-ease(time,5.6,8.9);
    const handFocus=ease(time,2.65,3.8)-ease(time,5.05,6.9);
    const yaw=Math.PI-.23-1.6*side,pitch=-.13-.12*side;
    return {progress:1,look:{...p,yaw,pitch,handFocus,detail:.72+1.18*focus}};
  };
}
