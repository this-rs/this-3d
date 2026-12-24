import {asked, openStage, reference} from './support/stage.mjs';
import {whole} from '../examples/liquid-light/scenes.mjs';
const scenes = reference('liquid-light-scenes.json'), {engines, gpu} = asked();
for (const engine of engines) {
  const stage = await openStage(engine, {gpu});
  try {
    const frame = whole(scenes).find(f => f.name === 'glass');
    for (const n of [64, 1, 1, 2, 4, 8, 16]) {
      await stage.call('shifts', n);
      const t = Date.now(); await stage.call('mount', frame.scene, frame.width, frame.height, {light: 'traced'}); const ms = Date.now() - t;
      const told = await stage.call('compareMap');
      console.log(engine, n, ms + ' ms', JSON.stringify(told));
    }
  } finally { await stage.close(); }
}
process.exit(0);
