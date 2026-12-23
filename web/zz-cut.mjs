import {readFileSync} from 'node:fs';
import {openStage} from './scripts/support/stage.mjs';
const scenes = JSON.parse(readFileSync('../crates/optics/tests/fixtures/same-picture-scenes.json')), name = process.argv[2] ?? 'cut', {scene} = scenes.frames.find(f => f.name === name), px = (process.argv[3] ?? '35,15 35,16 35,23').split(' ').map(t => t.split(',').map(Number));
const stage = await openStage('blink', {});
const show = async (label, s) => { const a = (await stage.call('mount', s, 48, 36, {light: 'traced'})).pixels, b = (await stage.call('trace', s, 48, 36)).pixels; let n = 0; for (let k = 0; k < a.length; k++) if (Math.abs(a[k] - b[k]) > 2) n++; console.log(label, 'off', n, px.map(([x, y]) => `${a.slice(3 * (48 * y + x), 3 * (48 * y + x) + 3)} view ${b.slice(3 * (48 * y + x), 3 * (48 * y + x) + 3)}`).join(' | ')); };
await show('all', scene);
for (const node of scene.nodes) await show('without ' + node.id, {...scene, nodes: scene.nodes.filter(n => n !== node)});
await stage.close(); process.exit(0);
