import {readFileSync} from 'node:fs';
import {openStage} from './scripts/support/stage.mjs';
const scenes = JSON.parse(readFileSync('../crates/optics/tests/fixtures/same-picture-scenes.json')), {scene} = scenes.frames.find(f => f.name === 'cut');
const stage = await openStage('blink', {});
const s = {...scene, nodes: scene.nodes.filter(n => n.id === 'd-veil')};
console.log(JSON.stringify(scene.materials.find(m => m.id === 'veil')), JSON.stringify(scene.textures));
const a = (await stage.call('mount', s, 48, 36, {light: 'traced'})).pixels, b = (await stage.call('trace', s, 48, 36)).pixels;
for (let y = 12; y < 27; y++) { let line = ''; for (let x = 33; x < 48; x++) { const k = 3 * (48 * y + x), d = Math.max(...[0, 1, 2].map(c => Math.abs(a[k + c] - b[k + c]))); line += String(d > 0 ? d : b[k] === 16 ? '.' : '-').padStart(4); } console.log(String(y).padStart(3), line); }
if (process.env.DBG) for (let y = 14; y < 19; y++) console.log(y, Array.from({length: 6}, (_, i) => a.slice(3 * (48 * y + 34 + i), 3 * (48 * y + 34 + i) + 3).join()).join(' | '));
await stage.close(); process.exit(0);
