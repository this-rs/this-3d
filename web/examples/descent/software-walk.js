import {capacityOptions} from './exertion.js';
import {worldFrame} from './world.js';
import {eyeHeight,radius} from './site.js';
import {createWalker,resetMotion} from './walk.js';
import {obstacles} from './software-biome.js';
import {smooth} from '../../presentation/planet-rings.js';

// Keep the same tangent chart throughout a visit. A new chart for every
// metre walked would move the plants and reset horizontal momentum.
export function landing({lat,lon},basis,initial){
  const frame=worldFrame(lat,lon),b=frame.basis;
  const dot=i=>basis[0]*b[i]+basis[1]*b[i+1]+basis[2]*b[i+2];
  // Keep the original tangent frame when taking over an existing walk.
  // Walking and Three share yaw; only the rasterizer reverses its sign.
  const pose={x:initial?.x??0,z:initial?.z??0,yaw:initial?.yaw??-Math.atan2(dot(6),dot(0))};
  const fixed=[];
  fixed.nearby=(x,z)=>obstacles(frame,x,z);
  const profile=capacityOptions(new URLSearchParams(globalThis.location?.search));
  const move=createWalker(frame.height,fixed,{...profile,swim:true,inertia:true});
  let pitch=initial?.pitch??-.11;
  function location(){
    const {x,z}=pose;
    return frame.location(x,radius-(x*x+z*z)/(4*radius),z);
  }
  function view(altitude){
    const {x,z,yaw}=pose,h=frame.height(x,z);
    const tilt=smooth(Math.log(820/altitude)/Math.log(820/eyeHeight));
    const y=altitude+Math.max(0,h)-Math.min(eyeHeight-.38,Math.max(0,-h))*tilt;
    return {lat,lon,x,y,z,yaw:-yaw,pitch:-Math.PI/2+tilt*(Math.PI/2+pitch)};
  }
  return {
    location,view,dirty:!!initial,
    get recovering(){return pose.exertion?.ventilation>.01;},
    get coasting(){return !!pose.coasting;},
    stop(){resetMotion(pose);},
    aimMoon([x,y,z]){
      if(y<0)return false;
      this.dirty=true;
      pose.yaw=Math.atan2(-x,-z);
      // The Moon may pass almost exactly overhead, above the ordinary
      // drag limit. Keep the centre of the disc on the optical axis.
      pitch=Math.asin(Math.min(1,y));
      return true;
    },
    turn(dx,dy){
      this.dirty=true;
      pose.yaw-=dx;
      pitch=Math.max(-1.54,Math.min(1.48,pitch-dy));
    },
    walk(input,seconds){
      const changed=move(pose,input,seconds);
      this.dirty||=changed;
      return changed;
    },
  };
}
