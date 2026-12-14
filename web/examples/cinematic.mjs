// Headless: the host owns the clock. Here it is a fixed 60 Hz step.
import {MOTION_STEP} from '@this-rs/3d/motion';
import {createCinematicPlayer, resolveCinematicCamera, validateCinematic} from '@this-rs/3d/cinematic';
import {cinematic, scene} from './cinematic-sequencer/opening.js';

const doc = validateCinematic(cinematic, {scene});
// Node positions the host knows: the scene's, then whatever the cinematic wrote.
const places = new Map(scene.nodes.map(node => [node.id, node.position ?? [0, 0, 0]]));
const trace = [];
const player = createCinematicPlayer(doc, {
  onEvent: (event, {skipped}) => trace.push({tick, event: event.name, ...(event.data ? {data: event.data} : {}), skipped}),
  onEnd: ({reason, time}) => trace.push({tick, end: reason, time}),
});

let tick = 0;
player.play();
while (player.state === 'playing') {
  // tick * step is exact on every key; a running sum of 1/60 would drift.
  const sample = player.advanceTo(++tick * MOTION_STEP);
  for (const node of sample.nodes) if (node.position) places.set(node.node, node.position);
  if (tick % 120 === 0) {
    const {position, target, fov, shot} = resolveCinematicCamera(sample.camera, id => places.get(id));
    trace.push({tick, time: sample.time, shot, position, target, fov, fade: sample.fade.value, letterbox: sample.letterbox});
  }
}
console.log(JSON.stringify(trace.map(row => JSON.stringify(row)), null, 1).replaceAll('\\"', '"'));
