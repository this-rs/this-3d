import {asked, openStage, reference} from './support/stage.mjs';
import {whole} from '../examples/liquid-light/scenes.mjs';
const scenes = reference('liquid-light-scenes.json'), {engines, gpu} = asked();
for (const engine of engines) {
  const stage = await openStage(engine, {gpu});
  try {
    for (const name of ['glass', 'gathered-near']) {
      const frame = whole(scenes).find(f => f.name === name), times = [];
      for (let k = 0; k < 4; k++) { const t = Date.now(); await stage.call('mount', frame.scene, frame.width, frame.height, {light: 'traced'}); times.push(Date.now() - t); }
      const moved = []; const id = frame.scene.nodes.at(-1).id;
      for (let k = 0; k < 4; k++) { const t = Date.now(); await stage.call('move', id, .01 * (k + 1)); await stage.call('capture'); moved.push(Date.now() - t); }
      console.log(stage.version, name, 'montages', times.join(' '), 'ms; déplacements', moved.join(' '), 'ms');
    }
  } finally { await stage.close(); }
}
process.exit(0);
