// Où, de combien, et de quel côté l'image du verre s'écarte du traceur.
import {asked, openStage, reference} from './support/stage.mjs';
import {whole} from '../examples/liquid-light/scenes.mjs';
const scenes = reference('liquid-light-scenes.json'), tracer = reference('liquid-light-tracer.json');
const {engines, gpu} = asked(), W = {};
const bytes = v => { const c = Math.min(1, Math.max(0, v)); return 255 * (c <= .0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - .055); };
const unpack = (text, size, unit = 1) => Array.from({length: text.length / size}, (_, k) => Number.parseInt(text.slice(size * k, size * k + size), 16) * unit);
const frames = (typeof whole === 'function' ? whole(scenes) : scenes.frames);
for (const engine of engines) {
  const stage = await openStage(engine, {gpu});
  try {
    for (const frame of frames.filter(f => f.name === 'glass')) {
      const stored = tracer.frames.find(f => f.name === 'glass'), ids = unpack(stored.ids, 2), colour = unpack(stored.colour, 4, tracer.colourUnit), {width, height} = frame;
      const names = frame.scene.nodes.map(n => n.id).sort();
      for (const [what, scene] of [['un', frame.scene], ['deux', frame.scene], ['trois', frame.scene]]) {
        const shot = await stage.call('mount', scene, width, height, {light: 'traced'}), rows = [];
        for (let y = 1; y < height - 1; y++) for (let x = 1; x < width - 1; x++) {
          const at = y * width + x, around = [-width - 1, -width, -width + 1, -1, 0, 1, width - 1, width, width + 1].map(s => at + s);
          if (!ids[at] || around.some(k => ids[k] !== ids[at])) continue;
          let far = 0, over = -99;
          for (let c = 0; c < 3; c++) { const near = around.map(k => bytes(colour[3 * k + c])), d = Math.abs(shot.pixels[3 * at + c] - bytes(colour[3 * at + c])); far = Math.max(far, d); over = Math.max(over, d - 2 - (Math.max(...near) - Math.min(...near))); }
          rows.push({id: names[ids[at] - 1], x, y, far, over, got: shot.pixels.slice(3 * at, 3 * at + 3), want: colour.slice(3 * at, 3 * at + 3).map(v => Number(bytes(v).toFixed(1))), around: around.map(k => Number(bytes(colour[3 * k + 1]).toFixed(1)))});
        }
        console.log('PROBE ' + JSON.stringify(await stage.call('probe')));
        const hash = shot.pixels.reduce((h, v) => (Math.imul(h, 31) + v) | 0, 7);
        console.log(`== ${stage.version} ${what} ${hash} ${shot.renderer}`);
        for (const id of ['b-ball', 'c-block', 'd-rod']) for (const r of rows.filter(r => r.id === id).sort((a, b) => b.over - a.over).slice(0, 2)) console.log(JSON.stringify(r));
      }
    }
  } finally { await stage.close(); }
}
process.exit(0);
