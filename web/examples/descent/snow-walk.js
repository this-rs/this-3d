import {MOTION_STEP as dt} from '../../src/motion.js';

// Give control to the player after a few paces, with the same inertia,
// foot contacts and compression as a walk started from the keyboard.
export function snowWalk(view,walk){
  const pose={x:view.spawn.x,z:view.spawn.z,heading:0,yaw:0,elapsed:0,distance:0};
  view.simulate(pose);
  for(let i=0;i<222;i++){
    const {x,z}=pose;
    pose.moving=walk(pose,{forward:i<187?1:0},dt);
    const step=Math.hypot(pose.x-x,pose.z-z);
    pose.elapsed+=dt;
    pose.distance+=step;
    pose.pace=step/dt;
    view.simulate(pose);
    view.tracks.update(pose.x,pose.z);
  }
  return pose;
}
