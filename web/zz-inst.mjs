import {readFileSync} from 'node:fs';
import {openStage} from './scripts/support/stage.mjs';
const scenes = JSON.parse(readFileSync('../crates/optics/tests/fixtures/same-picture-scenes.json')), {scene} = scenes.frames.find(f => f.name === 'placed');
const stage = await openStage('blink', {});
const {pixels} = await stage.call('mount', scene, 192, 144, {light: 'traced'});
const only = structuredClone(scene); only.nodes = only.nodes.map(n => n.id === 'd-row' ? {...n, visible: false} : n);
const {pixels: without} = await stage.call('mount', only, 192, 144, {light: 'traced'});
let n = 0, sum = 0; const rows = []; for (let k = 0; k < pixels.length; k += 3) if (Math.max(...[0,1,2].map(c => Math.abs(pixels[k+c]-without[k+c]))) > 2) { n++; sum += pixels[k]*3+pixels[k+1]*5+pixels[k+2]*7; }
console.log('of the row', n, sum);
await stage.close(); process.exit(0);
