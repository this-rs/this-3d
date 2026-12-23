import {whole} from './examples/liquid-light/scenes.mjs';
import {openStage, reference} from './scripts/support/stage.mjs';
const scenes = reference('liquid-light-scenes.json'), stage = await openStage('blink'), linear = b => { const v = b / 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; };
for (const name of (process.argv[2] ?? 'gathered-under').split(',')) {
  const f = whole(scenes).find(f => f.name === name);
  console.log(JSON.stringify(f.scene.nodes.map(n => ({...n, mesh: n.mesh && {n: n.mesh.positions.length}}))), JSON.stringify(f.scene.materials), JSON.stringify(f.scene.lights), JSON.stringify(f.scene.camera), f.width, f.height);
  for (const light of ['followed', 'traced']) {
    const {pixels} = await stage.call('mount', f.scene, f.width, f.height, {light});
    const row = [0, 5, 10, 20, 30, 40, 50, 59].filter(x => x < f.width).map(x => [0, 1, 2].map(c => (linear(pixels[3 * ((f.height >> 1) * f.width + x) + c]) / f.columns[x][c]).toFixed(3)).join('/'));
    console.log(light, row.join('  '));
  }
}
await stage.close(); process.exit(0);
