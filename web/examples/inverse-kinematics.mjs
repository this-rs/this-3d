// A foot planted on sloped ground given by a height function: the leg is a
// two-bone chain, the foot is then tilted onto the ground by an aim.
// Run with `node web/examples/inverse-kinematics.mjs`. No renderer is needed:
// the solvers take and return plain positions and rotations.
import {IDENTITY, rotate, solveAimIk, solveTwoBoneIk} from '../presentation/inverse-kinematics.js';

const ANKLE=.08;
// The host's ground: any pure function of the horizontal position.
export const height=(x,z)=>.25*x+.1*Math.sin(2*x)+.05*z;
function normal(x,z){
  const step=1e-4;
  const dx=(height(x+step,z)-height(x-step,z))/(2*step), dz=(height(x,z+step)-height(x,z-step))/(2*step);
  const size=Math.sqrt(dx*dx+1+dz*dz);
  return [-dx/size,1/size,-dz/size];
}

export function plantFoot(step){
  // The animated pose, as a clip would give it on flat ground: the hip 0.9
  // above the ground, the knee slightly forward, the foot below.
  const x=step*.4, hip=[x,height(x,0)+.9,0];
  const knee=[x+.08,hip[1]-.46,0], foot=[x+.15,hip[1]-.92,0];

  // 1. Plant the ankle above the ground under the animated foot.
  const ground=height(foot[0],foot[2]);
  const planted=solveTwoBoneIk({root:hip,mid:knee,tip:foot,target:[foot[0],ground+ANKLE,foot[2]],
    pole:[1,0,0], // the knee bends forward
    maxBend:2.6});

  // 2. Tilt the foot so that its up axis follows the ground normal.
  const slope=normal(foot[0],foot[2]);
  const tilted=solveAimIk({position:planted.tip,rotation:IDENTITY,
    target:[planted.tip[0]+slope[0],planted.tip[1]+slope[1],planted.tip[2]+slope[2]],
    forward:[0,1,0],up:[1,0,0],maxAngle:.6});
  return {x,ground,hip,animated:{knee,foot},planted,tilted,soleUp:rotate(tilted.rotation,[0,1,0]),slope};
}

if(import.meta.url===new URL(process.argv[1],'file:').href){
  for(let step=0;step<8;step++){
    const {x,ground,planted,tilted,soleUp}=plantFoot(step);
    console.log(`x=${x.toFixed(1)} ground=${ground.toFixed(4)} ankle=${planted.tip[1].toFixed(4)} `
      +`reached=${planted.reached} bend=${planted.bend.toFixed(3)} `
      +`sole_up=[${soleUp.map(v=>v.toFixed(3)).join(', ')}] tilt=${tilted.angle.toFixed(3)}`
      +(tilted.clamped?' (clamped)':''));
  }
}
