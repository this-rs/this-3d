import {asked, openStage, reference} from './support/stage.mjs';
import {whole} from '../examples/liquid-light/scenes.mjs';
const scenes = reference('liquid-light-scenes.json'), {engines, gpu} = asked();
for (const engine of engines) { const stage = await openStage(engine, {gpu});
  try { for (const name of ['glass', 'gathered-past', 'gathered-far']) { const frame = whole(scenes).find(f => f.name === name); await stage.call('mount', frame.scene, frame.width, frame.height, {light: 'traced'}); console.log(process.env.TAG, name, JSON.stringify(await stage.call('probe'))); } } finally { await stage.close(); } }
process.exit(0);
