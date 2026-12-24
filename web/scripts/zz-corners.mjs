import {asked, openStage, reference} from './support/stage.mjs';
import {whole} from '../examples/liquid-light/scenes.mjs';
const scenes = reference('liquid-light-scenes.json'), {engines, gpu} = asked();
for (const engine of engines) { const stage = await openStage(engine, {gpu});
  try { for (const only of ['d-rod', 'c-block', 'b-ball']) { const frame = whole(scenes).find(f => f.name === 'glass'), scene = structuredClone(frame.scene); scene.nodes = scene.nodes.filter(n => n.id === only || n.id.startsWith('a-')); await stage.call('mount', scene, frame.width, frame.height, {light: 'traced'}); const told = await stage.call('corners'); console.log('CORPS', only); for (const [name, g] of Object.entries(told.groups)) console.log('  ', name, JSON.stringify(g)); } } finally { await stage.close(); } }
process.exit(0);
