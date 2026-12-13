import {createWorld} from '@this-rs/3d/world';

export const STEPS = 24;
export const RESTORE_AT = 12;
const body = 'ball';

export async function runRecipe({document, assetCatalog}, {accepted, restoreAt} = {}) {
  let world = await createWorld(document, {assetCatalog});
  const initial = world.pose(body), frames = [];
  try {
    for (let tick = 0; tick < STEPS; tick++) {
      if (tick === restoreAt) {
        const snapshot = world.checkpoint();
        world.dispose();
        world = await createWorld(document, {assetCatalog, snapshot});
      }
      const wrenches = accepted
        ? (accepted[tick].wrenches ?? [])
        : tick < 10 ? [{body, atTick: tick, force: [.6, 0, 0]}] : [];
      frames.push({receipt: world.step([], {wrenches}), pose: world.pose(body)});
    }
    return {initial, frames};
  } finally {world.dispose();}
}
