import {createWorld} from '@this-rs/3d/world';

export const STEPS = 48;
export const RESTORE_AT = 24;
export function crossed(trace) {
  return trace.frames.flatMap(frame => frame.receipt.sensorEvents ?? []).some(event =>
    event.sensor === 'finish' && event.body === 'ball' && event.kind === 'enter');
}
export async function playCorridor(document, {accepted, restoreAt} = {}) {
  let world = await createWorld(document);
  const frames = [];
  try {
    const initial = world.pose('ball');
    const gate = world.pose('gate');
    for (let tick = 0; tick < STEPS; tick++) {
      if (tick === restoreAt) {
        const snapshot = world.checkpoint();
        world.dispose();
        world = await createWorld(document, {snapshot});
      }
      const wrenches = accepted ? (accepted[tick].wrenches ?? [])
        : tick < 8 ? [{body: 'ball', atTick: tick, force: [25, 0, 0]}] : [];
      frames.push({receipt: world.step([], {wrenches}), pose: world.pose('ball')});
    }
    return {initial, gate, frames};
  } finally {world.dispose();}
}
