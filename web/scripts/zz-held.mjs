import {writeFileSync} from 'node:fs';
import {asked, openStage, reference} from './support/stage.mjs';
import {whole} from '../examples/liquid-light/scenes.mjs';
const scenes = reference('liquid-light-scenes.json'), tracer = reference('liquid-light-tracer.json'), {engines} = asked();
const bytes = v => { const c = Math.min(1, Math.max(0, v)); return Math.round(255 * (c <= .0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - .055)); };
const stage = await openStage(engines[0] ?? 'blink', {});
try { const frame = whole(scenes).find(f => f.name === 'glass-held'), stored = tracer.frames.find(f => f.name === 'glass-held');
  const want = Array.from({length: stored.colour.length / 4}, (_, k) => bytes(parseInt(stored.colour.slice(4 * k, 4 * k + 4), 16) * tracer.colourUnit)), out = {width: frame.width, height: frame.height, want};
  for (const map of [256, 512, 1024, 2048]) { const scene = structuredClone(frame.scene); scene.lights[1].shadow.mapSize = map; out[map] = Array.from((await stage.call('mount', scene, frame.width, frame.height, {light: 'traced'})).pixels); }
  writeFileSync(process.env.OUT ?? '/tmp/so/held.json', JSON.stringify(out));
} finally { await stage.close(); }
process.exit(0);
