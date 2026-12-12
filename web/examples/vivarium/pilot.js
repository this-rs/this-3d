import {createGrip} from '../../src/grip.js';

// The drone stays within the illuminated part of this tank. A released
// beacon slows down through linear drag, without changing its pose by hand.
export function createPilot(world) {
  const grip = createGrip(world, {actor:'pilot', bodies:['beacon']});
  const pilot = world.actor('pilot');
  return (move, hold) => {
    const [x,,z] = world.pose('pilot').position;
    const limit = (p,v,bound) => Math.abs(p) >= bound && p*v > 0 ? 0 : v;
    const direction = [limit(x,move[0],5.35),limit(z,move[1],3.35)];
    const {status,wrenches} = grip.sample(hold
      ? {body:'beacon',observedAt:world.tick,offset:[0,.8,0]}
      : {body:null,observedAt:world.tick});
    if (status !== 'holding') {
      const beacon = world.rigidBodyKinematics('beacon');
      if (beacon) wrenches.push({body:'beacon',atTick:world.tick,
        force:beacon.linearVelocity.map(v => -6*beacon.mass*v)});
    }
    const receipt = world.step([pilot.intent(direction,world.tick)],{wrenches});
    return {status,receipt};
  };
}
