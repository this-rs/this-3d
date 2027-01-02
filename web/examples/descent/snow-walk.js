import {MOTION_STEP as dt} from '../../src/motion.js';

// Test fixture only. Exercise a reproducible five-metre walk through the
// actual controller and pressure solver, outside the player's journal.
export function snowWalk(view,walk,{preview=false}={}){
  const pose={x:view.spawn.x,z:view.spawn.z,heading:0,yaw:0,elapsed:0,distance:0};
  if(!preview)view.simulate(pose);
  for(let i=0;i<222;i++){
    const {x,z}=pose;
    pose.moving=walk(pose,{forward:i<187?1:0},dt);
    const step=Math.hypot(pose.x-x,pose.z-z);
    pose.elapsed+=dt;
    pose.distance+=step;
    pose.pace=step/dt;
    if(!preview){
      view.simulate(pose);
      view.tracks.update(pose.x,pose.z);
    }
  }
  return pose;
}
