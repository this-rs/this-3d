import {asked, openStage, reference} from './support/stage.mjs';
import {whole} from '../examples/liquid-light/scenes.mjs';
const scenes = reference('liquid-light-scenes.json'), {engines, gpu} = asked();
const diff = (a, b, width) => { let n = 0, most = 0, at = null; const list = []; for (let k = 0; k < a.length; k += 3) { const d = Math.max(Math.abs(a[k] - b[k]), Math.abs(a[k + 1] - b[k + 1]), Math.abs(a[k + 2] - b[k + 2])); if (d) { n++; list.push([d, (k / 3) % width, Math.floor(k / 3 / width)]); if (d > most) { most = d; at = [(k / 3) % width, Math.floor(k / 3 / width)]; } } } return JSON.stringify({pixels: n, most, at, first: list.sort((p, q) => q[0] - p[0]).slice(0, 6)}); };
for (const engine of engines) { const stage = await openStage(engine, {gpu});
  try { const frame = whole(scenes).find(f => f.name === 'glass');
    for (const [what, light, gathers] of [['suivi, recueilli', 'followed', true], ['suivi, sans', 'followed', false], ['une épaisseur', undefined, false], ['une épaisseur, recueilli', undefined, true], ['rayons, recueilli', 'traced', true], ['rayons, sans', 'traced', false]]) {
      const scene = structuredClone(frame.scene); if (!gathers) delete scene.lights[1].shadow.caustics;
      const {pixels: one} = await stage.call('mount', scene, frame.width, frame.height, light ? {light} : {}), {pixels: two} = await stage.call('capture');
      await stage.call('loseAndRestore'); const {pixels: three} = await stage.call('capture'), {pixels: four} = await stage.call('capture');
      const {pixels: five} = await stage.call('mount', scene, frame.width, frame.height, light ? {light} : {});
      console.log(stage.version, what, '| encore', diff(one, two, frame.width), '| après la perte', diff(one, three, frame.width), '| encore', diff(three, four, frame.width), '| remonté', diff(one, five, frame.width));
    }
  } finally { await stage.close(); } }
process.exit(0);
