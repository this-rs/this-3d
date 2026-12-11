import {PhysicsWorld, advanceFrame, SceneMotion, MOTION_STEP} from '@this-rs/3d';

const world = await PhysicsWorld.create();
try {
  const actor = {id: 'capsule'};
  world.addActor(actor.id, 0, 0, 0.4);
  world.addObstacle('wall', 2, 0.5, 0, 0.1, 0.5, 1);
  const scene = new SceneMotion({pose: a => ({...world.getPosition(a.id), yaw: 0})});
  scene.capture([actor], 0);
  for (let tick = 1; tick <= 90; tick++) {
    advanceFrame(world, [{id: actor.id, dx: 0.04, dy: -0.02, dz: 0}]);
    scene.capture([actor], tick * MOTION_STEP);
  }
  console.log({tick: world.tickCount, pose: Array.from(scene.sample(0.5).subarray(0, 4))});
} finally {
  world.dispose();
}
