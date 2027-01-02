import {sceneStart} from './scene-start.js';

const pose=sceneStart('#ilot');
export const horizonEpoch=96480;

// Repeat the same ascent and return twice. Offset the automatic downward
// pitch on ascent so the distant shore and its mirror stay in the frame.
export function horizonMotion(t){
  const time=Math.max(0,Math.min(t,10)),angle=2*Math.PI*(time%5)/5;
  const side=Math.sin(angle),lift=(1-Math.cos(angle))/2;
  // Leave the walker's planted feet at the landing site. Only translate
  // the target once the boom has pulled away from the character.
  const air=Math.max(0,Math.min(1,(lift-.78)/.19));
  return {progress:1-.16*lift,look:{
    x:pose.x,z:pose.z+3*side*air*air*(3-2*air),yaw:pose.yaw+.032*side,
    pitch:pose.pitch+.23*lift+.012*Math.sin(2*angle),
    heading:pose.yaw,thirdPerson:pose.third,detail:pose.detail,observer:'human',
    time,elapsed:time,fallTime:time,weatherTime:horizonEpoch,
  }};
}
