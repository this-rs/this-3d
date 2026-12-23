// scratch: ms a frame of the liquid scenes by the way of drawing, in a small picture
import {whole} from './examples/liquid-light/scenes.mjs';
import {openStage, reference} from './scripts/support/stage.mjs';
const scenes = reference('liquid-light-scenes.json'), gpu = process.argv.includes('--gpu'), stage = await openStage(process.argv[2] ?? 'blink', {gpu}), [w, h] = (process.env.SIZE ?? '240x160').split('x').map(Number), frames = +(process.env.FRAMES ?? 4);
const lit = reference('lit-reference-scenes.json'), same = reference('same-picture-scenes.json');
const jobs = [['ripples', whole(scenes).find(f => f.name === 'ripples').scene], ['glass', whole(scenes).find(f => f.name === 'glass').scene], ['lit', lit.frames[0].scene], ['lit-by-day', same.frames.find(f => f.name === 'lit-by-day').scene], ['clear-rough', same.frames.find(f => f.name === 'clear-rough').scene]];
for (const [name, scene] of jobs) for (const light of ['screen', 'followed', 'traced']) {
  const t = Date.now(); await stage.call('mount', scene, w, h, {light}); const mounted = Date.now() - t, cost = await stage.call('cost', {frames});
  console.log(name.padEnd(12), light.padEnd(9), 'mount', mounted, 'ms;', JSON.stringify(cost));
}
await stage.close(); process.exit(0);
