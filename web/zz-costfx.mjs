// scratch: what effects cost by each way: node zz-costfx.mjs W H frames [variantes]
import {openStage} from './scripts/support/stage.mjs';
import {measured} from './examples/same-picture/scenes.mjs';
const [w = '320', h = '180', frames = '3', only = ''] = process.argv.slice(2), {smoky, clear} = measured(), keep = (...ids) => ({...smoky, effects: smoky.effects.filter(e => ids.includes(e.id))});
const variants = {rien: clear, fumée: keep('smoke'), feu: keep('fire'), 'fumée et feu': keep('smoke', 'fire'), 'une brume': keep('fog'), 'fumée, une brume': keep('smoke', 'fog'), 'fumée, feu, deux brumes': keep('smoke', 'fire', 'fog', 'far'), 'sans particules': keep('sea', 'fog', 'far', 'sign', 'mark', 'rim'), tout: smoky};
const stage = await openStage(process.env.ENGINE ?? 'blink', {gpu: process.env.GPU === '1'});
for (const [name, scene] of Object.entries(variants)) { if (only && !only.split(',').includes(name)) continue; const row = [];
  for (const light of (process.env.WAYS ?? 'screen,traced').split(',')) { const start = Date.now(); const {renderer} = await stage.call('mount', scene, +w, +h, {light}, 2.6); const mount = Date.now() - start, {drawn, graphics} = await stage.call('cost', {frames: +frames, warm: 1, time: 2.6}); row.push(`${light} ${drawn.toFixed(1)} (${graphics?.toFixed?.(1) ?? graphics}; montage ${mount})`); }
  console.log(name.padEnd(26), row.join('  ')); }
await stage.close(); process.exit(0);
